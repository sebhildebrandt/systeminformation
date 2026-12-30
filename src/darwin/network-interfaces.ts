import { networkInterfaces as osNetworkInterfaces } from 'node:os';
import { getValue, nextTick, toInt } from '../common';
import { DARWIN, MAX_BUFFER_SIZE } from '../common/const';
import { exec, execFile, shareInflight } from '../common/exec';
import { cloneObj } from '../common/index';
import { cleanDnsServers, type DnsConfig, filterDefaultInterface, readResolvConf, testVirtualNic } from '../common/network';
import { isPrototypePolluted, mathMin, sanitizeShellString } from '../common/security';
import type { NetworkInterfaceData } from '../common/types';
import { networkInterfaceDefault } from './network-interface-default';

let _interfaces: any = {}; // nodejs structure
let _networkInterfaces: NetworkInterfaceData[] = []; // si structure

const splitSectionsNics = (lines: string[]) => {
  const result = [];
  let section: any[] = [];
  lines.forEach((line) => {
    if (!line.startsWith('\t') && !line.startsWith(' ')) {
      if (section.length) {
        result.push(section);
        section = [];
      }
    }
    section.push(line);
  });
  if (section.length) {
    result.push(section);
  }
  return result;
};

const parseLinesDarwinNics = (sections: any[]) => {
  const nics: any[] = [];
  sections.forEach((section) => {
    const nic: any = {
      iface: '',
      mtu: null,
      mac: '',
      ip6: '',
      ip4: '',
      speed: null,
      type: '',
      operstate: '',
      duplex: '',
      internal: false,
      bridgeMembers: [] as string[]
    };
    const first = section[0];
    nic.iface = first.split(':')[0].trim();
    const parts = first.split('> mtu');
    nic.mtu = parts.length > 1 ? toInt(parts[1]) : null;
    if (Number.isNaN(nic.mtu)) {
      nic.mtu = null;
    }
    nic.internal = parts[0].toLowerCase().indexOf('loopback') > -1;
    section.forEach((line: string) => {
      if (line.trim().startsWith('ether ')) {
        nic.mac = line.split('ether ')[1].toLowerCase().trim();
      }
      if (line.trim().startsWith('inet6 ') && !nic.ip6) {
        nic.ip6 = line.split('inet6 ')[1].toLowerCase().split('%')[0].split(' ')[0];
      }
      if (line.trim().startsWith('inet ') && !nic.ip4) {
        nic.ip4 = line.split('inet ')[1].toLowerCase().split(' ')[0];
      }
      // bridges list their enslaved interfaces as "member: en1 flags=..."
      if (line.trim().startsWith('member: ')) {
        nic.bridgeMembers.push(line.trim().split(/\s+/)[1]);
      }
    });
    let speed = getValue(section, 'link rate');
    nic.speed = speed ? parseFloat(speed) : null;
    if (nic.speed === null) {
      speed = getValue(section, 'uplink rate');
      nic.speed = speed ? parseFloat(speed) : null;
      if (nic.speed !== null && speed.toLowerCase().indexOf('gbps') >= 0) {
        nic.speed = nic.speed * 1000;
      }
    } else {
      if (speed.toLowerCase().indexOf('gbps') >= 0) {
        nic.speed = nic.speed * 1000;
      }
    }
    nic.type = getValue(section, 'type').toLowerCase().indexOf('wi-fi') > -1 ? 'wireless' : 'wired';
    const operstate = getValue(section, 'status').toLowerCase();
    nic.operstate = operstate === 'active' ? 'up' : operstate === 'inactive' ? 'down' : 'unknown';
    nic.duplex = getValue(section, 'media').toLowerCase().indexOf('half-duplex') > -1 ? 'half' : 'full';
    if (nic.ip6 || nic.ip4 || nic.mac) {
      nics.push(nic);
    }
  });
  return nics;
};

const getBsdNics = async () => {
  try {
    let stdout = '';
    try {
      ({ stdout } = await exec('/sbin/ifconfig -v', { maxBuffer: MAX_BUFFER_SIZE }));
    } catch {
      // OpenBSD ifconfig has no -v
      ({ stdout } = await exec('/sbin/ifconfig -a', { maxBuffer: MAX_BUFFER_SIZE }));
    }
    const lines = stdout.split('\n');
    const nsections = splitSectionsNics(lines);
    return parseLinesDarwinNics(nsections);
  } catch {
    return [];
  }
};

// the interface column differs per system (NetBSD / OpenBSD add Refs/Use/Mtu/Prio before it),
// so its position comes from the header instead of being hardcoded
export const parseBsdGateways = (stdout: string) => {
  const result: { [iface: string]: string } = {};
  let ifaceColumn = -1;
  for (const line of stdout.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] === 'Destination') {
      ifaceColumn = parts.findIndex((part) => /^(netif|interface|iface)$/i.test(part));
      continue;
    }
    if (parts[0] !== 'default' || parts.length < 3 || !parts[1].includes('.')) {
      continue;
    }
    // without a header only a BSD interface name is accepted, so flags cannot become the key
    const iface =
      ifaceColumn > 0
        ? parts[ifaceColumn]
        : parts
            .slice(2)
            .reverse()
            .find((part) => /^[a-z][a-z0-9]*\d$/.test(part));
    if (iface && !result[iface]) {
      result[iface] = parts[1];
    }
  }
  return result;
};

const getBsdGateways = async () => {
  try {
    const { stdout } = await exec('netstat -rn -f inet', { maxBuffer: MAX_BUFFER_SIZE });
    return parseBsdGateways(stdout);
  } catch {
    return {};
  }
};

// resolvers without an interface are global, those with a domain only serve that domain (/etc/resolver)
export const parseScutilDns = (stdout: string): DnsConfig => {
  const links: DnsConfig['links'] = {};
  const global: string[] = [];
  for (const resolver of stdout.split(/^resolver #\d+$/m).slice(1)) {
    const servers = [...resolver.matchAll(/^\s*nameserver\[\d+\]\s*:\s*(\S+)/gm)].map((match) => match[1]);
    const iface = resolver.match(/^\s*if_index\s*:\s*\d+ \((.+)\)/m)?.[1];
    if (iface && servers.length) {
      links[iface] = cleanDnsServers([...(links[iface] || []), ...servers]);
    } else if (!/^\s*domain\s*:/m.test(resolver)) {
      global.push(...servers);
    }
  }
  return { global: cleanDnsServers(global), links };
};

const getDnsServers = async (): Promise<DnsConfig> => {
  if (DARWIN) {
    try {
      return parseScutilDns((await exec('scutil --dns')).stdout);
    } catch {}
  }
  return { global: await readResolvConf(), links: {} };
};

// ioreg lists the controller (vendor / model) with its interface as child node - static, so cached
let _nicVendors: { [iface: string]: { vendor: string; model: string } } | null = null;

const getBsdNicVendors = async () => {
  if (_nicVendors) {
    return _nicVendors;
  }
  const result: { [iface: string]: { vendor: string; model: string } } = {};
  if (!DARWIN) {
    // ioreg does not exist on FreeBSD / NetBSD / OpenBSD
    _nicVendors = result;
    return result;
  }
  let complete = false;
  try {
    const { stdout } = await exec('ioreg -r -c IONetworkController -d 2 -w 0', { maxBuffer: MAX_BUFFER_SIZE });
    let vendor = '';
    let model = '';
    for (const line of stdout.split('\n')) {
      if (line.startsWith('+-o ')) {
        vendor = '';
        model = '';
        continue;
      }
      const value = line.match(/"IO(Vendor|Model)" = "(.*)"/);
      if (value) {
        if (value[1] === 'Vendor') {
          vendor = value[2];
        } else {
          model = value[2];
        }
        continue;
      }
      const child = line.match(/^\s+\+-o (\S+)\s+<class \S*Interface/);
      if (child && (vendor || model)) {
        result[child[1]] = { vendor, model };
      }
    }
    complete = true;
  } catch {}
  // a transient failure must not stay cached for the rest of the process
  if (complete) {
    _nicVendors = result;
  }
  return result;
};

const getBsdIfaceDHCPstatus = async (iface: string) => {
  try {
    const { stdout } = await execFile('ipconfig', ['getpacket', iface]);
    return stdout.split('\n').some((line) => line.startsWith('lease_time'));
  } catch {
    return false;
  }
};

export const networkInterfaces = async (filter = '', rescan = true): Promise<NetworkInterfaceData[]> => {
  await nextTick();
  const interfaces = osNetworkInterfaces();
  if (JSON.stringify(interfaces) === JSON.stringify(_interfaces) && !rescan) {
    return filterDefaultInterface(_networkInterfaces, filter);
  }
  // concurrent calls share one scan - the cache only counts as valid once it is filled
  return filterDefaultInterface(await shareInflight('networkInterfaces', () => scanInterfaces(interfaces)), filter);
};

const scanInterfaces = async (interfaces: any): Promise<NetworkInterfaceData[]> => {
  const result: NetworkInterfaceData[] = [];
  const dhcpJobs: Promise<void>[] = [];

  try {
    const [nics, defaultInterface, gateways, vendors, dns] = await Promise.all([getBsdNics(), networkInterfaceDefault(), getBsdGateways(), getBsdNicVendors(), getDnsServers()]);
    for (const nic of nics) {
      let ip4link = '';
      let ip4linksubnet = '';
      let ip6link = '';
      let ip6linksubnet = '';
      nic.ip4 = '';
      nic.ip6 = '';

      (interfaces[nic.iface] || []).forEach((details: any) => {
        if (details.family === 'IPv4' || details.family === 4) {
          if (!nic.ip4 && !nic.ip4.match(/^169.254/i)) {
            nic.ip4 = details.address;
            nic.ip4subnet = details.netmask;
          }
          if (nic.ip4.match(/^169.254/i)) {
            ip4link = details.address;
            ip4linksubnet = details.netmask;
          }
        }
        if (details.family === 'IPv6' || details.family === 6) {
          if (!nic.ip6 && !nic.ip6.match(/^fe80::/i)) {
            nic.ip6 = details.address;
            nic.ip6subnet = details.netmask;
          }
          if (nic.ip6.match(/^fe80::/i)) {
            ip6link = details.address;
            ip6linksubnet = details.netmask;
          }
        }
      });
      if (!nic.ip4 && ip4link) {
        nic.ip4 = ip4link;
        nic.ip4subnet = ip4linksubnet;
      }
      if (!nic.ip6 && ip6link) {
        nic.ip6 = ip6link;
        nic.ip6subnet = ip6linksubnet;
      }

      let ifaceSanitized = '';
      const s = isPrototypePolluted() ? '---' : sanitizeShellString(nic.iface);
      const l = mathMin(s.length, 2000);
      for (let i = 0; i <= l; i++) {
        if (s[i] !== undefined) {
          ifaceSanitized = ifaceSanitized + s[i];
        }
      }

      const entry: NetworkInterfaceData = {
        iface: nic.iface,
        ifaceName: nic.iface,
        vendor: vendors[nic.iface]?.vendor || '',
        model: vendors[nic.iface]?.model || '',
        default: nic.iface === defaultInterface,
        ip4: nic.ip4,
        ip4subnet: nic.ip4subnet || '',
        ip6: nic.ip6,
        ip6subnet: nic.ip6subnet || '',
        gateway: gateways[nic.iface] || '',
        mac: nic.mac,
        internal: nic.internal,
        virtual: nic.internal ? false : testVirtualNic(nic.iface, nic.iface, nic.mac),
        operstate: nic.operstate,
        type: nic.type,
        duplex: nic.duplex,
        mtu: nic.mtu,
        speed: nic.speed,
        dhcp: false,
        dnsSuffix: '',
        dnsServers: dns.links[nic.iface] || (nic.iface === defaultInterface ? dns.global : []),
        ieee8021xAuth: '',
        ieee8021xState: '',
        carrierChanges: 0,
        bridgeMembers: nic.bridgeMembers
      };
      result.push(entry);
      // ipconfig getpacket is macOS only
      if (DARWIN) {
        dhcpJobs.push(
          getBsdIfaceDHCPstatus(ifaceSanitized).then((dhcp) => {
            entry.dhcp = dhcp;
          })
        );
      }
    }
    await Promise.all(dhcpJobs);
    _interfaces = cloneObj(interfaces);
    _networkInterfaces = result;
  } catch {}
  return result;
};
