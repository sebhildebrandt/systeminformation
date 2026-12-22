import { readFile } from 'node:fs/promises';
import { release } from 'node:os';
import { cloneObj, getValue, nextTick } from '../common';
import { execOptsLinux, FREEBSD, NETBSD, OPENBSD } from '../common/const';
import { initSystem } from '../common/defaults';
import { exec } from '../common/exec';
import { DMI_PATH, fileExists, procPath, readSysfsMany } from '../common/files';
import { cleanDefaults } from '../common/parse';
import { decodePiCpuinfo, isRaspberry } from '../common/raspberry';

export const system = async () => {
  await nextTick();
  const result = cloneObj(initSystem);
  let { stdout } = await exec('export LC_ALL=C; dmidecode -t system 2>/dev/null; unset LC_ALL', execOptsLinux);
  let lines = stdout.split('\n');

  result.manufacturer = getValue(lines, 'manufacturer');
  result.model = getValue(lines, 'product name');
  result.version = getValue(lines, 'version');
  result.serial = getValue(lines, 'serial number');
  result.uuid = getValue(lines, 'uuid').toLowerCase();
  result.sku = getValue(lines, 'sku number');

  // Non-Root values
  try {
    lines = await readSysfsMany(DMI_PATH, ['product_name', 'product_serial', 'product_uuid', 'product_version', 'sys_vendor']);
    result.manufacturer = result.manufacturer === '' ? getValue(lines, 'sys_vendor') : result.manufacturer;
    result.model = result.model === '' ? getValue(lines, 'product_name') : result.model;
    result.version = result.version === '' ? getValue(lines, 'product_version') : result.version;
    result.serial = result.serial === '' ? getValue(lines, 'product_serial') : result.serial;
    result.uuid = result.uuid === '' ? getValue(lines, 'product_uuid').toLowerCase() : result.uuid;
  } catch {}
  result.manufacturer = cleanDefaults(result.manufacturer);
  result.model = cleanDefaults(result.model);
  result.version = cleanDefaults(result.version);
  result.serial = cleanDefaults(result.serial);
  result.uuid = cleanDefaults(result.uuid);
  result.sku = cleanDefaults(result.sku);
  result.model = result.model || 'Computer';
  result.serial = result.serial || '-';
  result.sku = result.sku || '-';

  // detect virtual (1)
  if (
    result.model.toLowerCase() === 'virtualbox' ||
    result.model.toLowerCase() === 'kvm' ||
    result.model.toLowerCase() === 'virtual machine' ||
    result.model.toLowerCase() === 'bochs' ||
    result.model.toLowerCase().startsWith('vmware') ||
    result.model.toLowerCase().startsWith('droplet')
  ) {
    result.virtual = true;
    switch (true) {
      case result.model.toLowerCase() === 'virtualbox':
        result.virtualHost = 'VirtualBox';
        break;
      // e.g. VMware7,1
      case result.model.toLowerCase().startsWith('vmware'):
        result.virtualHost = 'VMware';
        break;
      case result.model.toLowerCase() === 'kvm':
        result.virtualHost = 'KVM';
        break;
      case result.model.toLowerCase() === 'bochs':
        result.virtualHost = 'bochs';
        break;
    }
  }
  const manufacturer = result.manufacturer.toLowerCase();
  if (manufacturer.startsWith('vmware') || manufacturer === 'xen' || manufacturer.startsWith('qemu')) {
    result.virtual = true;
    switch (true) {
      // e.g. "VMware, Inc."
      case manufacturer.startsWith('vmware'):
        result.virtualHost = 'VMware';
        break;
      case manufacturer === 'xen':
        result.virtualHost = 'Xen';
        break;
      case manufacturer.startsWith('qemu'):
        result.virtualHost = result.virtualHost || 'QEMU';
        break;
    }
  }
  if (!result.virtual) {
    try {
      ({ stdout } = await exec('ls -1 /dev/disk/by-id/ 2>/dev/null; pciconf -lv 2>/dev/null || true', execOptsLinux));
      if (stdout.indexOf('_QEMU_') >= 0 || stdout.indexOf('QEMU ') >= 0) {
        result.virtual = true;
        result.virtualHost = 'QEMU';
      }
      if (stdout.indexOf('_VBOX_') >= 0) {
        result.virtual = true;
        result.virtualHost = 'VirtualBox';
      }
    } catch {}
  }
  if (FREEBSD || NETBSD || OPENBSD) {
    try {
      ({ stdout } = await exec('sysctl -i kern.hostuuid kern.hostid hw.model', execOptsLinux));
      const lines = stdout.toString().split('\n');
      if (!result.uuid) {
        result.uuid = getValue(lines, 'kern.hostuuid', ':').toLowerCase();
      }
      if (!result.serial || result.serial === '-') {
        result.serial = getValue(lines, 'kern.hostid', ':').toLowerCase();
      }
      if (!result.model || result.model === 'Computer') {
        result.model = getValue(lines, 'hw.model', ':').trim();
      }
    } catch {}
  }

  if (!result.virtual && (release().toLowerCase().indexOf('microsoft') >= 0 || release().toLowerCase().endsWith('wsl2'))) {
    const kernelVersion = parseFloat(release().toLowerCase());
    result.virtual = true;
    result.manufacturer = 'Microsoft';
    result.model = 'WSL';
    result.version = kernelVersion < 4.19 ? '1' : '2';
  }
  if ((FREEBSD || NETBSD || OPENBSD) && !result.virtualHost) {
    try {
      ({ stdout } = await exec('dmidecode -t 4', execOptsLinux));
      const procLines = stdout.toString().split('\n');
      const procManufacturer = getValue(procLines, 'manufacturer', ':', true);
      switch (procManufacturer.toLowerCase()) {
        case 'virtualbox':
          result.virtualHost = 'VirtualBox';
          break;
        case 'vmware':
          result.virtualHost = 'VMware';
          break;
        case 'kvm':
          result.virtualHost = 'KVM';
          break;
        case 'bochs':
          result.virtualHost = 'bochs';
          break;
      }
    } catch {}
  }
  // detect docker
  if ((await fileExists('/.dockerenv')) || (await fileExists('/.dockerinit'))) {
    result.model = 'Docker Container';
  }
  // detect virtual machines - guest side signals only: a KVM host logs kvm_amd / kvm_intel lines too (#1054)
  let hypervisorFlag = false;
  try {
    // x86: the CPU sets this flag only when running as a guest
    hypervisorFlag = /^flags\s*:.*\bhypervisor\b/m.test((await readFile(procPath('cpuinfo'))).toString());
  } catch {}
  let guestLines = '';
  try {
    ({ stdout } = await exec('dmesg 2>/dev/null | grep -iE "hypervisor detected|paravirtualized kernel on|hypervisor: origin" | grep -iE "vmware|qemu|kvm|xen"', execOptsLinux));
    guestLines = stdout.toString().toLowerCase().trim();
  } catch {
    // grep exits non-zero when nothing matches
  }
  if (hypervisorFlag || guestLines) {
    if (result.model === 'Computer') {
      result.model = 'Virtual machine';
    }
    result.virtual = true;
    if (guestLines.indexOf('vmware') >= 0 && !result.virtualHost) {
      result.virtualHost = 'VMware';
    }
    if (guestLines.indexOf('qemu') >= 0 && !result.virtualHost) {
      result.virtualHost = 'QEMU';
    }
    if (guestLines.indexOf('xen') >= 0 && !result.virtualHost) {
      result.virtualHost = 'Xen';
    }
    if (guestLines.indexOf('kvm') >= 0 && !result.virtualHost) {
      result.virtualHost = 'KVM';
    }
  }

  if (result.manufacturer === '' && result.model === 'Computer' && result.version === '') {
    // Check Raspberry Pi
    try {
      stdout = (await readFile(procPath('cpuinfo'))).toString();
    } catch {
      stdout = '';
    }
    if (stdout) {
      const lines = stdout.split('\n');
      result.model = getValue(lines, 'hardware', ':', true).toUpperCase();
      result.version = getValue(lines, 'revision', ':', true).toLowerCase();
      result.serial = getValue(lines, 'serial', ':', true);
      // reference values: https://elinux.org/RPi_HardwareHistory
      // https://www.raspberrypi.org/documentation/hardware/raspberrypi/revision-codes/README.md
      if (await isRaspberry(lines)) {
        const rPIRevision = decodePiCpuinfo(lines);
        result.model = rPIRevision.model;
        result.version = rPIRevision.revisionCode;
        result.manufacturer = 'Raspberry Pi Foundation';
        result.raspberry = {
          manufacturer: rPIRevision.manufacturer,
          processor: rPIRevision.processor,
          type: rPIRevision.type,
          revision: rPIRevision.revision
        };
      }
    }
  }
  return result;
};
