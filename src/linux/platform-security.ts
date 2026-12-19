import { readdir, readFile } from 'node:fs/promises';
import { cloneObj, getValue, nextTick } from '../common';
import { execOptsLinux } from '../common/const';
import { initPlatformSecurity } from '../common/defaults';
import { execSave } from '../common/exec';
import { fileExists, readFileLines, readSysfs } from '../common/files';
import type { PlatformAccessControlData, PlatformSecurityData } from '../common/types';

const EFI_GLOBAL = '8be4df61-93ca-11d2-aa0d-00e098032b8c';
const EFI_IMAGE_SECURITY = 'd719b2cb-3d3a-4596-a3bc-dad00e67656f';
const TPM = '/sys/class/tpm/tpm0';

// efivarfs: 4 attribute bytes, then the value
const readEfiFlag = async (name: string) => {
  try {
    const data = await readFile(`/sys/firmware/efi/efivars/${name}-${EFI_GLOBAL}`);
    return data.length > 4 ? data[4] === 1 : null;
  } catch (err) {
    // variable missing in a mounted efivarfs = firmware without secure boot support (as the kernel treats it)
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' && (await readdir('/sys/firmware/efi/efivars').catch(() => [])).length) {
      return false;
    }
    return null;
  }
};

// Microsoft's 2023 certificates (Windows / Microsoft / Option ROM UEFI CA 2023) in the signature database db
export const hasCa2023 = (db: Buffer) => db.toString('latin1').includes('UEFI CA 2023');

const readCa2023 = async () => {
  try {
    return hasCa2023(await readFile(`/sys/firmware/efi/efivars/db-${EFI_IMAGE_SECURITY}`));
  } catch {
    return null;
  }
};

// TPM manufacturer id is 4 ASCII chars packed into a uint32 ('INTC', 'IFX', 'AMD')
const vendorFromId = (id: number) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(id >>> 0);
  return buffer.toString('latin1').replace(/[\0\s]+/g, '');
};

export const parseTpm2Fixed = (stdout: string) => {
  const raw = (name: string) => {
    const match = new RegExp(`^${name}:\\s*\\n\\s*raw:\\s*(0x[0-9a-f]+)`, 'mi').exec(stdout);
    return match?.[1] ? parseInt(match[1], 16) : null;
  };
  const manufacturer = raw('TPM2_PT_MANUFACTURER');
  const v1 = raw('TPM2_PT_FIRMWARE_VERSION_1');
  const v2 = raw('TPM2_PT_FIRMWARE_VERSION_2');
  return {
    vendor: manufacturer === null ? '' : vendorFromId(manufacturer),
    // same notation as Win32_Tpm.ManufacturerVersion
    firmwareVersion: v1 === null ? '' : [v1 >>> 16, v1 & 0xffff, ...(v2 === null ? [] : [v2 >>> 16, v2 & 0xffff])].join('.')
  };
};

// SELinux and AppArmor both publish their state in sysfs - no sestatus / aa-status and no root
// needed. They exclude each other in practice, SELinux wins if both somehow answer
const accessControl = async (): Promise<PlatformAccessControlData> => {
  const enforce = await readSysfs('/sys/fs/selinux/enforce');
  if (enforce === '0' || enforce === '1') {
    const config = await readFileLines('/etc/selinux/config');
    const policy = config.find((line) => line.trim().startsWith('SELINUXTYPE='));
    return {
      module: 'selinux',
      enabled: true,
      mode: enforce === '1' ? 'enforcing' : 'permissive',
      policy: policy ? policy.split('=')[1].trim() : ''
    };
  }
  const apparmor = await readSysfs('/sys/module/apparmor/parameters/enabled');
  if (apparmor) {
    const enabled = apparmor.toUpperCase() === 'Y';
    // the mode parameter only exists on newer kernels, enforce is the AppArmor default
    const mode = await readSysfs('/sys/module/apparmor/parameters/mode');
    return {
      module: 'apparmor',
      enabled,
      mode: enabled ? mode || 'enforce' : 'disabled',
      policy: ''
    };
  }
  // selinuxfs unmounted but the policy still configured -> report the configured state
  const config = await readFileLines('/etc/selinux/config');
  const configured = config.find((line) => line.trim().startsWith('SELINUX='));
  if (configured) {
    return {
      module: 'selinux',
      enabled: false,
      mode: 'disabled',
      policy: ''
    };
  }
  return { module: '', enabled: false, mode: '', policy: '' };
};

const tpm = async (result: PlatformSecurityData) => {
  if (!(await fileExists(TPM))) return;
  result.securityChip.type = 'tpm';
  const major = await readSysfs(`${TPM}/tpm_version_major`);
  const caps = (await readSysfs(`${TPM}/caps`)) || (await readSysfs(`${TPM}/device/caps`));
  // tpm_version_major exists since kernel 5.6 - tpmrm (kernel 4.12+) is TPM 2.0 only
  if (major === '2' || (!major && (await fileExists('/sys/class/tpmrm/tpmrm0')))) {
    result.securityChip.specVersion = '2.0';
    // needs tpm2-tools and access to /dev/tpmrm0 - otherwise vendor / firmware stay empty
    const { stdout } = await execSave('tpm2_getcap properties-fixed 2>/dev/null', execOptsLinux);
    Object.assign(result.securityChip, parseTpm2Fixed(stdout));
  } else if (caps) {
    // TPM 1.2
    const lines = caps.split('\n');
    const manufacturer = getValue(lines, 'Manufacturer');
    result.securityChip.specVersion = getValue(lines, 'TCG version') || '1.2';
    result.securityChip.vendor = /^0x[0-9a-f]+$/i.test(manufacturer) ? vendorFromId(parseInt(manufacturer, 16)) : '';
    result.securityChip.firmwareVersion = getValue(lines, 'Firmware version');
  }
};

// e.g. "none [integrity] confidentiality"
export const parseLockdown = (content: string): PlatformSecurityData['os']['lockdown'] => {
  const mode = /\[(\w+)\]/.exec(content)?.[1];
  return mode === 'none' || mode === 'integrity' || mode === 'confidentiality' ? mode : '';
};

export const platformSecurity = async (): Promise<PlatformSecurityData> => {
  await nextTick();
  const result: PlatformSecurityData = cloneObj(initPlatformSecurity);
  if (await fileExists('/sys/firmware/efi')) {
    result.secureBoot.enabled = await readEfiFlag('SecureBoot');
    result.secureBoot.setupMode = await readEfiFlag('SetupMode');
    result.secureBoot.ca2023 = await readCa2023();
  } else if (await fileExists('/sys/firmware/acpi')) {
    // legacy BIOS boot (containers mask /sys/firmware completely - stays unknown there)
    result.secureBoot.enabled = false;
  }
  result.secureBoot.level = result.secureBoot.enabled === null ? '' : result.secureBoot.enabled ? 'full' : 'none';
  try {
    await tpm(result);
  } catch {}
  result.os.accessControl = await accessControl();
  result.os.lockdown = parseLockdown(await readSysfs('/sys/kernel/security/lockdown'));
  // an active IOMMU registers itself here (Intel VT-d / AMD-Vi / ARM SMMU)
  const iommus = await readdir('/sys/class/iommu').catch(() => null);
  result.dmaProtection = iommus ? iommus.length > 0 : null;
  return result;
};
