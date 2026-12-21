import { nextTick, toInt } from '../common';
import { initNetworkSpeed } from '../common/defaults';
import { execSecure, shareInflight } from '../common/exec';
import { calcNetworkSpeed } from '../common/network';
import { sanitizeInterfacesString } from '../common/security';
import type { NetworkStatsData } from '../common/types';
import { networkInterfaceDefault, networkInterfaces } from '../darwin';

// execSecure only settles on close - a wedged ifconfig/netstat must not leave
// networkStats() pending forever
const EXEC_OPTS = { timeout: 5000 };

const _network: any = Object.create(null);

// one ifconfig / netstat for all interfaces: networkStats('*') would otherwise start two processes per interface
const ifconfigAll = () => shareInflight('darwinIfconfig', () => execSecure('ifconfig', [], EXEC_OPTS));
const netstatAll = () => shareInflight('darwinNetstat', () => execSecure('netstat', ['-ibdn'], EXEC_OPTS));

const networkStatsSingle = async (iface: string): Promise<NetworkStatsData> => {
  await nextTick();
  // keep the queried interface name in cached and empty results (#779)
  const defaults = { ...initNetworkSpeed, iface };
  if (!_network[iface] || (_network[iface] && !_network[iface].ms) || (_network[iface]?.ms && Date.now() - _network[iface].ms >= 500)) {
    let operstate = 'unknown';
    let rx_bytes = 0;
    let tx_bytes = 0;
    let rx_packets = 0;
    let tx_packets = 0;
    let rx_dropped = 0;
    let rx_errors = 0;
    let tx_dropped = 0;
    let tx_errors = 0;

    const [ifconfig, netstat] = await Promise.all([ifconfigAll(), netstatAll()]);
    // ifconfig block of this interface: its header line plus the indented lines below
    const ifconfigLines = ifconfig.split('\n');
    const start = ifconfigLines.findIndex((l) => l.startsWith(`${iface}:`));
    const block: string[] = [];
    for (let i = start; start >= 0 && i < ifconfigLines.length && (i === start || /^\s/.test(ifconfigLines[i])); i++) {
      block.push(ifconfigLines[i]);
    }
    const statusLine = block.find((l) => l.includes('status')) || '';
    operstate = (statusLine.split(':')[1] || '').trim().toLowerCase();
    operstate = operstate === 'active' ? 'up' : operstate === 'inactive' ? 'down' : 'unknown';
    if (netstat) {
      // the first line of an interface is the <Link#n> line, tied to the NIC instead of an address
      // (netstat marks a down interface with a trailing '*')
      const line = netstat.split('\n').find((l, i) => i > 0 && l.split(' ')[0].replace(/\*$/, '') === iface);
      if (line) {
        const stats = line.replace(/ +/g, ' ').split(' ');
        const offset = stats.length > 11 ? 1 : 0;
        rx_bytes = toInt(stats[offset + 5]);
        // Ipkts / Opkts sit right before Ierrs / Oerrs
        rx_packets = toInt(stats[offset + 3]);
        rx_dropped = toInt(stats[offset + 10]);
        rx_errors = toInt(stats[offset + 4]);
        tx_bytes = toInt(stats[offset + 8]);
        tx_packets = toInt(stats[offset + 6]);
        tx_dropped = toInt(stats[offset + 10]);
        tx_errors = toInt(stats[offset + 7]);
        return calcNetworkSpeed({ iface, rx_bytes, tx_bytes, rx_packets, tx_packets, rx_dropped, rx_errors, tx_dropped, tx_errors, operstate }, _network);
      }
    }
    return defaults;
  } else {
    return {
      ...defaults,
      rx_bytes: _network[iface].rx_bytes,
      tx_bytes: _network[iface].tx_bytes,
      rx_packets: _network[iface].rx_packets,
      tx_packets: _network[iface].tx_packets,
      rx_sec: _network[iface].rx_sec,
      tx_sec: _network[iface].tx_sec,
      rx_dropped: _network[iface].rx_dropped,
      tx_dropped: _network[iface].tx_dropped,
      rx_errors: _network[iface].rx_errors,
      tx_errors: _network[iface].tx_errors,
      ms: _network[iface].last_ms,
      operstate: _network[iface].operstate
    };
  }
};

export const networkStats = async (interfaces = ''): Promise<NetworkStatsData[]> => {
  const result: NetworkStatsData[] = [];
  let interfacesArray: string[] = [];
  const interfacesSanitized = sanitizeInterfacesString(interfaces);
  if (interfaces === '') {
    interfacesArray = [await networkInterfaceDefault()];
  } else if (interfacesSanitized === '-') {
    return result;
  } else if (interfacesSanitized === '*') {
    const allIFaces = await networkInterfaces('', false);
    for (const iface of allIFaces || []) {
      interfacesArray.push(iface.iface);
    }
  } else {
    interfacesArray = interfacesSanitized.split('|');
  }
  const workload = [];
  for (const iface of interfacesArray) {
    workload.push(networkStatsSingle(iface.trim()));
  }
  if (workload.length) {
    return await Promise.all(workload);
  } else {
    return result;
  }
};
