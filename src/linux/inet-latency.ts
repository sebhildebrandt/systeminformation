import { nextTick } from '../common';
import { DARWIN, FREEBSD, LINUX, NETBSD, OPENBSD } from '../common/const';
import { execSecure } from '../common/exec';
import { sanitizeHost } from '../common/security';

export const inetLatency = async (host?: string) => {
  await nextTick();
  const hostSanitized = sanitizeHost(host);
  if (!hostSanitized) {
    return null;
  }
  let params: string[] = [];
  if (LINUX) {
    params = ['-c', '2', '-w', '3', hostSanitized];
  }
  if (FREEBSD) {
    params = ['-c', '2', '-t', '3', hostSanitized];
  }
  // -t is the TTL there, not a timeout - the exec timeout limits the call instead
  if (NETBSD || OPENBSD) {
    params = ['-c', '2', hostSanitized];
  }
  let cmd = 'ping';
  if (DARWIN) {
    params = ['-c2', '-t3', hostSanitized];
    // macOS ping is IPv4 only - ping6 has no -t, the exec timeout limits it instead
    if (hostSanitized.includes(':')) {
      cmd = 'ping6';
      params = ['-c2', hostSanitized];
    }
  }
  const stdout = await execSecure(cmd, params, { timeout: 4000 });
  let result = null;
  if (stdout) {
    const lines = stdout
      .split('\n')
      .filter((line) => line.indexOf('rtt') >= 0 || line.indexOf('round-trip') >= 0 || line.indexOf('avg') >= 0)
      .join('\n');

    const line = lines.split('=');
    if (line.length > 1) {
      const parts = line[1].split('/');
      if (parts.length > 1) {
        result = parseFloat(parts[1]);
      }
    }
  }
  return result;
};
