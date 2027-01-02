import { readFile, stat } from 'node:fs/promises';
import { nextTick } from '../common';
import { getCodepage } from '../common/codepage';
import { execOptsWin, WINDIR } from '../common/const';
import { initOsInfo } from '../common/defaults';
import { execFile } from '../common/exec';
import { getLogoFile, getWindowsRelease } from '../common/mappings';
import { ps, psStatic, REG_EXE } from '../common/windows';

const readUefi = async () => {
  try {
    const logFile = `${WINDIR}\\Panther\\setupact.log`;
    // skip huge logs
    if ((await stat(logFile)).size > 50 * 1024 * 1024) {
      throw new Error('setupact.log too large');
    }
    const content = await readFile(logFile, 'latin1');
    const line = content
      .split('\n')
      .filter((l) => l.includes('Detected boot environment'))
      .join('\n');
    if (line) {
      return line.toLowerCase().includes('efi');
    }
  } catch {}
  return (process.env.firmware_type || '').toLowerCase().includes('efi');
};

// Get-HotFix is slow (WMI): cached, but refreshed hourly so long running processes see new updates
const HOTFIX_TTL_MS = 60 * 60 * 1000;
let _hotFix: { time: number; result: Promise<string> } | null = null;
const lastHotFix = () => {
  if (!_hotFix || Date.now() - _hotFix.time > HOTFIX_TTL_MS) {
    const result = ps.exec(
      "Get-HotFix | Where-Object { $_.Description -match 'Update' } | Sort-Object InstalledOn -Descending | Select-Object -First 1 -ExpandProperty InstalledOn | ForEach-Object { $_.ToString('yyyy-MM-ddTHH:mm:ss', [Globalization.CultureInfo]::InvariantCulture) }"
    );
    result.catch(() => {
      _hotFix = null;
    });
    _hotFix = { time: Date.now(), result };
  }
  return _hotFix.result;
};

// boot mode cannot change at runtime - parsing setupact.log is expensive
let _uefi: Promise<boolean> | null = null;
const windowsIsUefi = () => {
  if (!_uefi) _uefi = readUefi();
  return _uefi;
};

// the marker is a subkey that only exists while a reboot is pending - null if neither parent key is readable
const REBOOT_KEYS = [
  ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing', 'RebootPending'],
  ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update', 'RebootRequired']
];

export const getRebootRequired = async (): Promise<boolean | null> => {
  const results = await Promise.all(
    REBOOT_KEYS.map(([key, marker]) =>
      execFile(REG_EXE, ['query', key], execOptsWin).then(
        ({ stdout }) =>
          stdout
            .toString()
            .split(/\r?\n/)
            .some((line) => line.trim().endsWith(`\\${marker}`)),
        () => null
      )
    )
  );
  return results.includes(true) ? true : results.includes(false) ? false : null;
};

const parseRegValues = (stdout: string) => {
  const values: Record<string, string> = {};
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.match(/^\s+(\S+)\s+REG_\w+\s+(.*)$/);
    if (match) values[match[1]] = match[2].trim();
  }
  return values;
};

export const osInfo = async () => {
  await nextTick();
  const result = await initOsInfo();
  const rebootRequired = getRebootRequired();
  try {
    result.logofile = getLogoFile();
    result.release = result.kernel;
    const workload = [];
    workload.push(execFile(REG_EXE, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'], execOptsWin).then(({ stdout }) => stdout.toString()));
    workload.push(psStatic('(Get-CimInstance Win32_ComputerSystem).HypervisorPresent'));
    workload.push(ps.exec('[bool](Get-Process dwm -ErrorAction SilentlyContinue)'));
    // latest installed OS update (date only, QFE has no time part)
    workload.push(lastHotFix());

    const data = await Promise.allSettled(workload).then((results) => results.map((result) => (result.status === 'fulfilled' ? result.value : null)));
    const reg = parseRegValues(data[0] || '');
    result.build = reg.CurrentBuildNumber || reg.CurrentBuild || '';
    const buildNum = parseInt(result.build, 10);
    // ProductName still reads "Windows 10" on Windows 11
    const productName = buildNum >= 22000 ? (reg.ProductName || '').replace(/^Windows 10\b/, 'Windows 11') : reg.ProductName || '';
    result.distro = productName ? `Microsoft ${productName}` : '';
    result.serial = reg.ProductId || '';
    const servicePack = (reg.CSDVersion || '').match(/\d+/);
    result.servicepack = `${servicePack ? servicePack[0] : '0'}.0`;
    result.codepage = getCodepage();
    result.hypervisor =
      String(data[1] || '')
        .toLowerCase()
        .indexOf('true') !== -1;
    result.codename = reg.DisplayVersion || '';
    if (!result.codename) {
      result.codename = getWindowsRelease(buildNum);
    }

    result.remoteSession = (process.env.SESSIONNAME || '').toUpperCase().startsWith('RDP-');
    const uefi = await windowsIsUefi();
    result.uefi = uefi;
    const installDate = parseInt(reg.InstallDate || '', 16);
    result.installDate = installDate ? new Date(installDate * 1000) : null;
    // dwm.exe running = Desktop Window Manager active, '' = headless (e.g. server core)
    result.displayServer = data[2] && data[2].toString().toLowerCase().indexOf('true') >= 0 ? 'dwm' : '';
    if (data[3]) {
      const lastUpdate = new Date(data[3].toString().trim());
      result.lastUpdate = Number.isNaN(lastUpdate.getTime()) ? null : lastUpdate;
    }
  } catch {}
  result.rebootRequired = await rebootRequired;
  return result;
};
