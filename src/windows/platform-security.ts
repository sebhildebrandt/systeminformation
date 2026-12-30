import { cloneObj, nextTick } from '../common';
import { initPlatformSecurity } from '../common/defaults';
import type { PlatformSecurityData } from '../common/types';
import { psArray, psStatic } from '../common/windows';

// Win32_Tpm needs admin rights and takes seconds without - the TPM device (no admin) still tells presence and spec version.
// It is read from the registry, Win32_PnPEntity (slow) is only the fallback
const SCRIPT = [
  String.raw`$sb=(Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' -ErrorAction SilentlyContinue).UEFISecureBootEnabled`,
  String.raw`$fw=(Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control' -ErrorAction SilentlyContinue).PEFirmwareType`,
  String.raw`$cap=(Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\Servicing' -ErrorAction SilentlyContinue).WindowsUEFICA2023Capable`,
  `$db=try { [Text.Encoding]::ASCII.GetString((Get-SecureBootUEFI -Name db -ErrorAction Stop).Bytes) -match 'UEFI CA 2023' } catch { $null }`,
  // blocked in ConstrainedLanguage
  `$admin=try { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) } catch { $false }`,
  `$tpm=if ($admin) { Get-CimInstance -Namespace root/cimv2/security/microsofttpm -ClassName Win32_Tpm -ErrorAction SilentlyContinue | Select-Object ManufacturerIdTxt,ManufacturerVersion,SpecVersion }`,
  String.raw`$dev=@(try { $e=Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\TPM\Enum' -ErrorAction Stop; for ($i=0; $i -lt $e.Count; $i++) { $id=$e."$i"; $p=Get-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Enum\$id" -ErrorAction SilentlyContinue; (@($id) + @($p.HardwareID) + @($p.CompatibleIDs)) -join ' ' } } catch {})`,
  `if (-not $dev) { $dev=@(Get-CimInstance Win32_PnPEntity -Filter "PNPClass='SecurityDevices'" -ErrorAction SilentlyContinue | ForEach-Object { (@($_.DeviceID) + @($_.HardwareID) + @($_.CompatibleID)) -join ' ' }) }`,
  `$dg=Get-CimInstance -Namespace root/Microsoft/Windows/DeviceGuard -ClassName Win32_DeviceGuard -ErrorAction SilentlyContinue | Select-Object VirtualizationBasedSecurityStatus,SecurityServicesRunning,AvailableSecurityProperties`,
  '@{sb=$sb;fw=$fw;cap=$cap;db=$db;tpm=$tpm;dev=$dev;dg=$dg} | ConvertTo-Json -Depth 3 -Compress'
].join('; ');

export const parseWindowsPlatformSecurity = (data: any): PlatformSecurityData => {
  const result: PlatformSecurityData = cloneObj(initPlatformSecurity);
  if (data?.sb === 0 || data?.sb === 1) {
    result.secureBoot.enabled = data.sb === 1;
    result.secureBoot.level = data.sb === 1 ? 'full' : 'none';
  } else if (data?.fw === 1) {
    // PEFirmwareType 1 = legacy BIOS boot - no secure boot
    result.secureBoot.enabled = false;
    result.secureBoot.level = 'none';
  }
  // db itself needs admin rights - WindowsUEFICA2023Capable: 0 = not in db, 1 = in db, 2 = also booting with it
  if (typeof data?.db === 'boolean') {
    result.secureBoot.ca2023 = data.db;
  } else if (data?.cap === 0 || data?.cap === 1 || data?.cap === 2) {
    result.secureBoot.ca2023 = data.cap > 0;
  }
  const tpm = psArray(data?.tpm)[0];
  const devices = psArray(data?.dev).map((id) => String(id).toUpperCase());
  const specFromDevice = devices.some((id) => id.includes('MSFT0101')) ? '2.0' : devices.some((id) => id.includes('PNP0C31')) ? '1.2' : '';
  if (tpm || specFromDevice) {
    result.securityChip = {
      type: 'tpm',
      vendor: String(tpm?.ManufacturerIdTxt || '').replace(/[\0\s]+/g, ''),
      model: '',
      specVersion:
        String(tpm?.SpecVersion || '')
          .split(',')[0]
          ?.trim() || specFromDevice,
      firmwareVersion: String(tpm?.ManufacturerVersion || '').trim()
    };
  }
  // VBS status 2 = running; services 2 = HVCI; properties 3 = DMA protection
  const dg = psArray(data?.dg)[0];
  if (dg) {
    result.os.vbs = Number(dg.VirtualizationBasedSecurityStatus) === 2;
    result.os.hvci = psArray(dg.SecurityServicesRunning).map(Number).includes(2);
    result.dmaProtection = psArray(dg.AvailableSecurityProperties).map(Number).includes(3);
  }
  return result;
};

export const platformSecurity = async (): Promise<PlatformSecurityData> => {
  await nextTick();
  try {
    return parseWindowsPlatformSecurity(await psStatic(SCRIPT));
  } catch {
    return cloneObj(initPlatformSecurity);
  }
};
