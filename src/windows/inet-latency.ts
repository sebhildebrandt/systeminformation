import { nextTick } from '../common';
import { sanitizeHost } from '../common/security';
import { ps } from '../common/windows';

export const inetLatency = async (host?: string) => {
  await nextTick();
  const hostSanitized = sanitizeHost(host);
  let result: number | null = null;
  if (!hostSanitized) {
    return result;
  }
  try {
    const stdout = await ps.exec(`ping ${hostSanitized} -n 1`);
    if (stdout) {
      const lines = stdout.toString().split('\r\n').splice(1);
      lines.forEach((line: string) => {
        // minimum, maximum, average - with a cyrillic unit on Russian systems
        if ((line.toLowerCase().match(/ms|мс/g) || []).length === 3) {
          result = parseFloat(line.split('=').pop() || '');
        }
      });
    }
    return result;
  } catch {
    return result;
  }
};
