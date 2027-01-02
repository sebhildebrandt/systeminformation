import { getValue, nextTick, toInt } from '../common';
import { isPrototypePolluted, sanitizeServiceString } from '../common/security';
import type { ServiceData } from '../common/types';
import { ps } from '../common/windows';

// whitelist via char compare - no String/RegExp prototype methods involved
const psServiceName = (srv: unknown): string => {
  const s = String(srv);
  let name = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i] || '';
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === ' ' || c === '_' || c === '.' || c === '-' || c === '@') {
      name += c;
    }
  }
  return name;
};

export const services = async (serviceNames: string): Promise<ServiceData[]> => {
  await nextTick();
  const result: ServiceData[] = [];
  if (!isPrototypePolluted()) {
    let srvs = sanitizeServiceString(serviceNames);
    const dataSrv: any[] = [];
    // names like MSSQL$SQLEXPRESS never reach PowerShell: query all services and compare here
    const names = String(serviceNames || '')
      .toLowerCase()
      .split(',')
      .map((name) => name.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
    const unsafe = srvs[0] !== '*' && names.some((name) => name !== psServiceName(name));
    if (unsafe) {
      srvs = names;
    }

    try {
      let wincommand = 'Get-CimInstance Win32_Service';
      if (srvs[0] !== '*' && !unsafe) {
        wincommand += ' -Filter "';
        srvs.forEach((srv: string) => {
          // whitelist: srv is inserted into a PowerShell string
          // display name too: the caption match below only sees what this filter returns
          wincommand += `Name='${psServiceName(srv)}' or DisplayName='${psServiceName(srv)}' or `;
        });
        wincommand = `${wincommand.slice(0, -4)}"`;
      }
      wincommand += ' | select Name,Caption,Started,StartMode,ProcessId | fl';

      const stdout: string = await ps.exec(wincommand);
      if (stdout) {
        const serviceSections = stdout.split(/\n\s*\n/);
        serviceSections.forEach((element) => {
          if (element.trim() !== '') {
            const lines = element.trim().split('\r\n');
            const srvName = getValue(lines, 'Name', ':', true).toLowerCase();
            const srvCaption = getValue(lines, 'Caption', ':', true).toLowerCase();
            const started = getValue(lines, 'Started', ':', true);
            const startMode = getValue(lines, 'StartMode', ':', true);
            const pid = toInt(getValue(lines, 'ProcessId', ':', true));
            if ((srvs.length === 1 && srvs[0] === '*') || srvs.indexOf(srvName) >= 0 || srvs.indexOf(srvCaption) >= 0) {
              result.push({
                name: srvName,
                running: started.toLowerCase() === 'true',
                startmode: startMode,
                lastChanged: null,
                pids: [pid],
                cpu: 0,
                mem: 0
              });
              dataSrv.push(srvName);
              dataSrv.push(srvCaption);
            }
          }
        });
        if (srvs.length !== 1 || srvs[0] !== '*') {
          const srvsMissing = srvs.filter((e: string) => {
            return dataSrv.indexOf(e) === -1;
          });
          srvsMissing.forEach((srvName: string) => {
            result.push({
              name: srvName,
              running: false,
              startmode: '',
              lastChanged: null,
              pids: [],
              cpu: 0,
              mem: 0
            });
          });
        }
        return result;
      } else {
        srvs.forEach((srvName: string) => {
          result.push({
            name: srvName,
            running: false,
            startmode: '',
            lastChanged: null,
            pids: [],
            cpu: 0,
            mem: 0
          });
        });
        return result;
      }
    } catch {}
  }
  return result;
};
