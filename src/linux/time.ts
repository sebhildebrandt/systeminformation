import { uptime } from 'node:os';
import { execSave } from '../common/exec';

export const nixTime = async () => {
  try {
    const { stdout } = await execSave('date +%Z && date +%z && ls -l /etc/localtime 2>/dev/null');
    const lines = stdout.toString().split('\n');
    if (lines.length > 3 && !lines[0]) {
      lines.shift();
    }
    let timezone = lines[0] || '';
    if (timezone.startsWith('+') || timezone.startsWith('-')) {
      timezone = 'GMT';
    }
    // date follows TZ, /etc/localtime does not
    const useTZ = /^:?[^:/]/.test(process.env.TZ || '');
    return {
      current: Date.now(),
      uptime: uptime(),
      timezone: lines[1] ? timezone + lines[1] : timezone,
      timezoneName: useTZ ? Intl.DateTimeFormat().resolvedOptions().timeZone || '' : lines[2] && lines[2].indexOf('/zoneinfo/') > 0 ? lines[2].split('/zoneinfo/')[1] || '' : ''
    };
  } catch {
    return null;
  }
};
