import { isIP } from 'node:net';
import { readFileLines } from './files';
import { toInt } from './index';
import { wifiFrequencies } from './mappings';
import type { NetworkInterfaceData, NetworkStatsData } from './types';

export type DnsConfig = { global: string[]; links: { [iface: string]: string[] } };

export const isLinkLocal = (ip: string) => /^(169\.254\.|fe80:)/i.test(ip);

// plain addresses only: 1.1.1.1:53#name, [fe80::1]:53%eth0 -> 1.1.1.1, fe80::1
export const cleanDnsServers = (values: string[]) => [
  ...new Set(
    values
      .map((value) =>
        value
          .trim()
          .replace(/[#%].*$/, '')
          .replace(/^\[(.+)\](:\d+)?$/, '$1')
          .replace(/^([\d.]+):\d+$/, '$1')
      )
      .filter((value) => isIP(value))
  )
];

export const readResolvConf = async (file = '/etc/resolv.conf') => cleanDnsServers((await readFileLines(file)).map((line) => line.match(/^\s*nameserver\s+(\S+)/)?.[1] || ''));

// result of the last measurement, for calls within 500 ms of it
export const cachedNetworkStats = (defaults: NetworkStatsData, last: any): NetworkStatsData => ({
  ...defaults,
  rx_bytes: last.rx_bytes,
  tx_bytes: last.tx_bytes,
  rx_packets: last.rx_packets,
  tx_packets: last.tx_packets,
  rx_sec: last.rx_sec,
  tx_sec: last.tx_sec,
  rx_dropped: last.rx_dropped,
  tx_dropped: last.tx_dropped,
  rx_errors: last.rx_errors,
  tx_errors: last.tx_errors,
  ms: last.last_ms,
  operstate: last.operstate
});

export const wifiDBFromQuality = (quality: string) => {
  const qual = parseFloat(quality);
  if (Number.isNaN(qual)) {
    return null;
  }
  if (qual < 0) {
    return 0;
  }
  if (qual >= 100) {
    return -50;
  }
  return qual / 2 - 100;
};

export const wifiQualityFromDB = (db: number | string) => {
  const dbValue = typeof db === 'number' ? db : parseFloat(db);
  if (Number.isNaN(dbValue)) {
    return null;
  }
  const result = 2 * (dbValue + 100);
  return Math.min(result, 100);
};

// 6 GHz reuses the channel numbers of 2.4 and 5 GHz
export const wifiFrequencyFromChannel = (channel: number, is6GHz = false) => {
  if (is6GHz && channel) {
    return 5950 + 5 * channel;
  }
  return Object.keys(wifiFrequencies).includes(String(channel)) ? wifiFrequencies[channel] : null;
};

export const wifiChannelFromFrequencies = (frequency: number) => {
  let channel = 0;
  for (const key in wifiFrequencies) {
    if (Object.keys(wifiFrequencies).includes(key)) {
      if (wifiFrequencies[key] === frequency) {
        channel = toInt(key);
      }
    }
  }
  return channel;
};

export const getFirstExternalNetworkInterface = (interfaces: any) => {
  let ifacename = '';
  let ifacenameFirst = '';

  let scopeid = 9999;

  // fallback - "first" external interface (sorted by scopeid)
  for (const dev in interfaces) {
    (interfaces[dev] || []).forEach((details: any) => {
      if (details && details.internal === false) {
        ifacenameFirst = ifacenameFirst || dev; // fallback if no scopeid
        if (details.scopeid && details.scopeid < scopeid) {
          ifacename = dev;
          scopeid = details.scopeid;
        }
      }
    });
  }
  return ifacename || ifacenameFirst || '';
};

export const testVirtualNic = (iface: string, ifaceName: string, mac: string) => {
  const virtualMacs = [
    '00:00:00:00:00:00',
    '00:03:FF',
    '00:05:69',
    '00:0C:29',
    '00:0F:4B',
    '00:13:07',
    '00:13:BE',
    '00:15:5D',
    '00:16:3E',
    '00:1C:42',
    '00:21:F6',
    '00:24:0B',
    '00:50:56',
    '00:A0:B1',
    '00:E0:C8',
    '08:00:27',
    '0A:00:27',
    '18:92:2C',
    '16:DF:49',
    '3C:F3:92',
    '54:52:00',
    'FC:15:97'
  ];
  if (mac) {
    return (
      virtualMacs.filter((item) => {
        return mac.toUpperCase().startsWith(item.substring(0, mac.length));
      }).length > 0 ||
      iface.toLowerCase().indexOf(' virtual ') > -1 ||
      ifaceName.toLowerCase().indexOf(' virtual ') > -1 ||
      iface.toLowerCase().indexOf('vethernet ') > -1 ||
      ifaceName.toLowerCase().indexOf('vethernet ') > -1 ||
      iface.toLowerCase().startsWith('veth') ||
      ifaceName.toLowerCase().startsWith('veth') ||
      iface.toLowerCase().startsWith('vboxnet') ||
      ifaceName.toLowerCase().startsWith('vboxnet')
    );
  } else {
    return false;
  }
};

// counters of one measurement - a single object because the positional variant had grown to
// nine same typed arguments, where a swapped pair produces wrong numbers silently
export type NetworkCounters = {
  iface: string;
  rx_bytes: number;
  tx_bytes: number;
  rx_packets: number;
  tx_packets: number;
  rx_dropped: number;
  rx_errors: number;
  tx_dropped: number;
  tx_errors: number;
  operstate: string;
};

// networkStats('*'): drop baselines of interfaces that are gone (e.g. veth of removed containers),
// otherwise the cache grows with every interface name ever seen. An empty list (lookup failed) keeps all
export const pruneNetworkStats = (_network: any, ifaces: string[]) => {
  if (ifaces.length) {
    for (const key of Object.keys(_network)) {
      if (!ifaces.includes(key)) {
        delete _network[key];
      }
    }
  }
};

export const calcNetworkSpeed = (counters: NetworkCounters, _network: any): NetworkStatsData => {
  const { iface, rx_bytes, tx_bytes, rx_packets, tx_packets, rx_dropped, rx_errors, tx_dropped, tx_errors, operstate } = counters;
  // a concurrent call refreshed the baseline while this one waited for its command - reuse its
  // result, a delta over a few ms gives 0 or a meaningless rate
  const last = _network[iface];
  if (last?.ms && Date.now() - last.ms < 500) {
    return {
      iface,
      operstate: last.operstate,
      rx_bytes: last.rx_bytes,
      rx_packets: last.rx_packets,
      rx_dropped: last.rx_dropped,
      rx_errors: last.rx_errors,
      tx_bytes: last.tx_bytes,
      tx_packets: last.tx_packets,
      tx_dropped: last.tx_dropped,
      tx_errors: last.tx_errors,
      rx_sec: last.rx_sec,
      tx_sec: last.tx_sec,
      ms: last.last_ms
    };
  }

  let rx_sec: number | null = null;
  let tx_sec: number | null = null;
  let rx_bytes_intervall = 0;
  let tx_bytes_intervall = 0;
  let ms = 0;
  if (_network[iface]?.ms) {
    ms = Date.now() - _network[iface].ms;
    rx_bytes_intervall = rx_bytes - _network[iface].rx_bytes;
    tx_bytes_intervall = tx_bytes - _network[iface].tx_bytes;
    rx_sec = rx_bytes_intervall >= 0 ? rx_bytes_intervall / (ms / 1000) : 0;
    tx_sec = tx_bytes_intervall >= 0 ? tx_bytes_intervall / (ms / 1000) : 0;
    _network[iface].rx_sec = rx_sec;
    _network[iface].tx_sec = tx_sec;
  } else {
    if (!_network[iface]) {
      _network[iface] = {};
    }
    _network[iface].rx_sec = null;
    _network[iface].tx_sec = null;
  }
  // the interval rx_sec/tx_sec were measured over - a cached result replays both, so it has to
  // report the same ms. Previously this stored an always empty result.ms, which made every cached
  // result claim ms: 0 next to a non null rx_sec
  _network[iface].last_ms = ms;
  _network[iface].rx_bytes = rx_bytes;
  _network[iface].tx_bytes = tx_bytes;
  _network[iface].rx_packets = rx_packets;
  _network[iface].tx_packets = tx_packets;
  _network[iface].rx_dropped = rx_dropped;
  _network[iface].rx_errors = rx_errors;
  _network[iface].tx_dropped = tx_dropped;
  _network[iface].tx_errors = tx_errors;
  _network[iface].ms = Date.now();
  _network[iface].operstate = operstate;
  return {
    iface,
    operstate,
    rx_bytes,
    rx_packets,
    rx_dropped,
    rx_errors,
    tx_bytes,
    tx_packets,
    tx_dropped,
    tx_errors,
    rx_sec,
    tx_sec,
    ms
  };
};

// copy, so callers can not mutate the cached list
export const filterDefaultInterface = (interfaces: NetworkInterfaceData[], filter: string) =>
  filter.toLowerCase().indexOf('default') >= 0 ? interfaces.filter((item) => item.default).slice(0, 1) : interfaces.slice();
