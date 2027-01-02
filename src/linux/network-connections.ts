import { nextTick, toInt } from '../common';
import { FREEBSD, MAX_BUFFER_SIZE, NETBSD, OPENBSD } from '../common/const';
import { execSave } from '../common/exec';
import type { NetworkConnectionData } from '../common/types';

// BSD netstat -na: "tcp4 0 0 192.168.1.10.22 192.168.1.2.54321 ESTABLISHED" - the port follows the last dot
const splitBsdAddress = (address: string) => {
  const pos = address.lastIndexOf('.');
  return pos > 0 ? [address.substring(0, pos), address.substring(pos + 1)] : [address, ''];
};

export const parseBsdNetstat = (stdout: string): NetworkConnectionData[] => {
  const result: NetworkConnectionData[] = [];
  for (const line of stdout.split('\n')) {
    const lineParts = line.trim().replace(/ +/g, ' ').split(' ');
    if (lineParts.length >= 6 && /^(tcp|udp)/.test(lineParts[0])) {
      const [localAddress, localPort] = splitBsdAddress(lineParts[3]);
      const [peerAddress, peerPort] = splitBsdAddress(lineParts[4]);
      result.push({ protocol: lineParts[0], localAddress, localPort, peerAddress, peerPort, state: lineParts[5], pid: null, process: '' });
    }
  }
  return result;
};

export const networkConnections = async (): Promise<NetworkConnectionData[]> => {
  await nextTick();
  const result: NetworkConnectionData[] = [];

  let stdout = '';
  let stderr = '';
  let cmd = 'export LC_ALL=C; netstat -tunap | grep "ESTABLISHED\\|SYN_SENT\\|SYN_RECV\\|FIN_WAIT1\\|FIN_WAIT2\\|TIME_WAIT\\|CLOSE\\|CLOSE_WAIT\\|LAST_ACK\\|LISTEN\\|CLOSING\\|UNKNOWN"; unset LC_ALL';
  if (FREEBSD || NETBSD || OPENBSD) {
    cmd = 'export LC_ALL=C; netstat -na | grep "ESTABLISHED\\|SYN_SENT\\|SYN_RECV\\|FIN_WAIT1\\|FIN_WAIT2\\|TIME_WAIT\\|CLOSE\\|CLOSE_WAIT\\|LAST_ACK\\|LISTEN\\|CLOSING\\|UNKNOWN"; unset LC_ALL';
  }
  ({ stdout, stderr } = await execSave(cmd, { maxBuffer: MAX_BUFFER_SIZE }));
  if (FREEBSD || NETBSD || OPENBSD) {
    return parseBsdNetstat(stdout);
  }
  const lines = stdout.split('\n');
  // netstat warns on stderr without root - the output is still valid
  if (stdout.trim()) {
    lines.forEach((line: string) => {
      const lineParts = line.replace(/ +/g, ' ').split(' ');
      if (lineParts.length >= 7) {
        let localip = lineParts[3];
        let localport = '';
        const localaddress = lineParts[3].split(':');
        if (localaddress.length > 1) {
          localport = localaddress[localaddress.length - 1];
          localaddress.pop();
          localip = localaddress.join(':');
        }
        let peerip = lineParts[4];
        let peerport = '';
        const peeraddress = lineParts[4].split(':');
        if (peeraddress.length > 1) {
          peerport = peeraddress[peeraddress.length - 1];
          peeraddress.pop();
          peerip = peeraddress.join(':');
        }
        const connstate = lineParts[5];
        const proc = lineParts[6].split('/');

        if (connstate) {
          result.push({
            protocol: lineParts[0],
            localAddress: localip,
            localPort: localport,
            peerAddress: peerip,
            peerPort: peerport,
            state: connstate,
            pid: proc[0] && proc[0] !== '-' ? toInt(proc[0]) : null,
            process: proc[1] ? proc[1].split(' ')[0].split(':')[0] : ''
          });
        }
      }
    });
    return result;
  } else {
    cmd = 'ss -tunap | grep "ESTAB\\|SYN-SENT\\|SYN-RECV\\|FIN-WAIT-1\\|FIN-WAIT-2\\|TIME-WAIT\\|CLOSE\\|CLOSE-WAIT\\|LAST-ACK\\|LISTEN\\|CLOSING"';
    ({ stdout, stderr } = await execSave(cmd, { maxBuffer: MAX_BUFFER_SIZE }));

    if (!stderr) {
      const lines = stdout.toString().split('\n');
      lines.forEach((line) => {
        const lineParts = line.replace(/ +/g, ' ').split(' ');
        if (lineParts.length >= 6) {
          let localip = lineParts[4];
          let localport = '';
          const localaddress = lineParts[4].split(':');
          if (localaddress.length > 1) {
            localport = localaddress[localaddress.length - 1];
            localaddress.pop();
            localip = localaddress.join(':');
          }
          let peerip = lineParts[5];
          let peerport = '';
          const peeraddress = lineParts[5].split(':');
          if (peeraddress.length > 1) {
            peerport = peeraddress[peeraddress.length - 1];
            peeraddress.pop();
            peerip = peeraddress.join(':');
          }
          // same names as netstat
          const connstate = lineParts[1] === 'ESTAB' ? 'ESTABLISHED' : lineParts[1].replace(/-/g, '_').replace('FIN_WAIT_', 'FIN_WAIT');
          const proc = line.match(/users:\(\("(.*?)",pid=(\d+)/);
          const process = proc ? proc[1].split(':')[0] : '';
          const pid = proc ? toInt(proc[2]) || null : null;
          if (connstate) {
            result.push({
              protocol: lineParts[0],
              localAddress: localip,
              localPort: localport,
              peerAddress: peerip,
              peerPort: peerport,
              state: connstate,
              pid,
              process
            });
          }
        }
      });
    }
    return result;
  }
};
