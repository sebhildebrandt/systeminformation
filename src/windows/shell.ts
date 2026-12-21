import { ps } from '../common/windows';

export const shell = async () => {
  let result = 'CMD';
  try {
    const ppid = Number(process.ppid);
    if (Number.isInteger(ppid) && ppid > 0) {
      // -Filter: WMI looks up the one process instead of listing all; pwsh.exe is PowerShell 7
      const stdout = await ps.exec(`Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=${ppid}" | select Name`);
      if (stdout && /powershell|pwsh/i.test(stdout.toString())) {
        result = 'PowerShell';
      }
    }
  } catch {}
  return result;
};
