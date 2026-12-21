import { nextTick, toInt } from '../common';
import { initNetworkSpeed } from '../common/defaults';
import { fileExists, readSysfs } from '../common/files';
import { cachedNetworkStats, calcNetworkSpeed, pruneNetworkStats } from '../common/network';
import { isSafePathSegment, sanitizeInterfacesString } from '../common/security';
import type { NetworkStatsData } from '../common/types';
import { networkInterfaceDefault, networkInterfaces } from './index';

const _network: any = Object.create(null);

const networkStatsSingle = async (iface: string): Promise<NetworkStatsData> => {
  await nextTick();
  // keep the queried interface name in cached and empty results (#779)
  const defaults = { ...initNetworkSpeed, iface };
  if (!_network[iface] || (_network[iface] && !_network[iface].ms) || (_network[iface]?.ms && Date.now() - _network[iface].ms >= 500)) {
    const dir = `/sys/class/net/${iface}`;
    if (isSafePathSegment(iface) && (await fileExists(dir))) {
      const [operstate, rx_bytes, tx_bytes, rx_packets, tx_packets, rx_dropped, rx_errors, tx_dropped, tx_errors] = await Promise.all([
        readSysfs(`${dir}/operstate`),
        ...['rx_bytes', 'tx_bytes', 'rx_packets', 'tx_packets', 'rx_dropped', 'rx_errors', 'tx_dropped', 'tx_errors'].map(async (f) => toInt(await readSysfs(`${dir}/statistics/${f}`)))
      ]);
      return calcNetworkSpeed({ iface, rx_bytes, tx_bytes, rx_packets, tx_packets, rx_dropped, rx_errors, tx_dropped, tx_errors, operstate }, _network);
    }
    return defaults;
  }
  return cachedNetworkStats(defaults, _network[iface]);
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
    pruneNetworkStats(_network, interfacesArray);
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
