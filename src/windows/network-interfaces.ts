import { networkInterfaces as osNetworkInterfaces } from 'node:os';
import { getValue, nextTick, toInt } from '../common';
import { execOptsWin } from '../common/const';
import { initNetworkInterface } from '../common/defaults';
import { exec, execFile, shareInflight } from '../common/exec';
import { cloneObj } from '../common/index';
import { cleanDnsServers, filterDefaultInterface, isLinkLocal, testVirtualNic } from '../common/network';
import { sanitizeString } from '../common/security';
import type { NetworkInterfaceData } from '../common/types';
import { ps, psArray } from '../common/windows';
import { networkInterfaceDefault } from './network-interface-default';

let _interfaces: any = {}; // nodejs structure
let _networkInterfaces: NetworkInterfaceData[] = []; // si structure

const parseLinesWindowsNics = (sections: any[], nconfigsections: any[]) => {
  const nics = [];
  for (let i = 0; i < sections.length; i++) {
    try {
      if (Object.hasOwn(sections, i)) {
        if (sections[i].trim() !== '') {
          const lines = sections[i].trim().split('\r\n');
          let linesNicConfig = null;
          try {
            linesNicConfig = nconfigsections?.[i] ? nconfigsections[i].trim().split('\r\n') : [];
          } catch {}

          const netEnabled = getValue(lines, 'NetEnabled', ':');
          let adapterType = getValue(lines, 'AdapterTypeID', ':') === '9' ? 'wireless' : 'wired';
          const ifacename = getValue(lines, 'Name', ':').replace(/\]/g, ')').replace(/\[/g, '(');
          const iface = getValue(lines, 'NetConnectionID', ':').replace(/\]/g, ')').replace(/\[/g, '(');
          if (ifacename.toLowerCase().indexOf('wi-fi') >= 0 || ifacename.toLowerCase().indexOf('wireless') >= 0) {
            adapterType = 'wireless';
          }
          if (netEnabled !== '') {
            const speed = toInt(getValue(lines, 'speed', ':').trim()) / 1000000;
            // Format-List renders the DefaultIPGateway array as {a, b}
            const gateway = (getValue(linesNicConfig, 'DefaultIPGateway', ':').replace(/[{}"]/g, '').split(',')[0] || '').trim();
            nics.push({
              mac: getValue(lines, 'MACAddress', ':').toLowerCase(),
              dhcp: getValue(linesNicConfig, 'dhcpEnabled', ':').toLowerCase() === 'true',
              gateway,
              vendor: getValue(lines, 'Manufacturer', ':'),
              model: getValue(lines, 'ProductName', ':') || getValue(lines, 'Description', ':'),
              name: ifacename,
              iface,
              speed: Number.isNaN(speed) ? null : speed,
              operstate: getValue(lines, 'NetConnectionStatus', ':') === '2' ? 'up' : 'down',
              type: adapterType
            });
          }
        }
      }
    } catch {}
  }
  return nics;
};

const getWindowsNics = async () => {
  let cmd = 'Get-CimInstance Win32_NetworkAdapter | fl Name,NetConnectionID,NetEnabled,NetConnectionStatus,AdapterTypeID,Speed,MACAddress,Manufacturer,ProductName,Description' + "; echo '#-#-#-#';";
  cmd += 'Get-CimInstance Win32_NetworkAdapterConfiguration | fl DHCPEnabled, DefaultIPGateway' + '';
  try {
    const stdout = String((await ps.exec(cmd)) || '');
    const data = stdout.split('#-#-#-#');
    const nsections = (data[0] || '').split(/\n\s*\n/);
    const nconfigsections = (data[1] || '').split(/\n\s*\n/);

    return parseLinesWindowsNics(nsections, nconfigsections);
  } catch {
    return [];
  }
};

// one entry per interface and address family; fec0:0:0:ffff::1-3 are placeholders of interfaces without IPv6 DNS
const getWindowsDnsServers = async () => {
  const result: { [iface: string]: string[] } = {};
  try {
    const entries = psArray(
      await ps.exec(
        "Get-CimInstance -Namespace root/StandardCimv2 MSFT_DNSClientServerAddress | Select-Object InterfaceAlias,@{n='Servers';e={$_.ServerAddresses -join ','}} | ConvertTo-Json -compress"
      )
    );
    for (const { InterfaceAlias, Servers } of entries) {
      const iface = String(InterfaceAlias).toLowerCase();
      const servers = cleanDnsServers(String(Servers || '').split(',')).filter((server) => !/^fec0:0:0:ffff::[123]$/i.test(server));
      result[iface] = [...(result[iface] || []), ...servers];
    }
  } catch {}
  return result;
};

const getWindowsDNSsuffixes = async () => {
  let iface: any = {};

  const dnsSuffixes = {
    primaryDNS: '',
    exitCode: 0,
    interfaces: <any[]>[]
  };

  try {
    const { stdout } = await exec('ipconfig /all', execOptsWin);
    const ipconfigArray = stdout.split('\r\n\r\n');

    ipconfigArray.forEach((element: any, index: number) => {
      if (index === 1) {
        const longPrimaryDNS = element.split('\r\n').filter((element: any) => {
          return element.toUpperCase().includes('DNS');
        });
        const primaryDNS = longPrimaryDNS[0].substring(longPrimaryDNS[0].lastIndexOf(':') + 1);
        dnsSuffixes.primaryDNS = primaryDNS.trim();
        if (!dnsSuffixes.primaryDNS) {
          dnsSuffixes.primaryDNS = 'Not defined';
        }
      }
      if (index > 1) {
        if (index % 2 === 0) {
          const name = element.substring(element.lastIndexOf(' ') + 1).replace(':', '');
          iface.name = name;
        } else {
          const connectionSpecificDNS = element.split('\r\n').filter((element: any) => {
            return element.toUpperCase().includes('DNS');
          });
          const dnsSuffix = connectionSpecificDNS[0].substring(connectionSpecificDNS[0].lastIndexOf(':') + 1);
          iface.dnsSuffix = dnsSuffix.trim();
          dnsSuffixes.interfaces.push(iface);
          iface = {};
        }
      }
    });

    return dnsSuffixes;
  } catch {
    return {
      primaryDNS: '',
      exitCode: 0,
      interfaces: []
    };
  }
};

const getWindowsIfaceDNSsuffix = (interfaces: any[], ifacename: string) => {
  let dnsSuffix = '';
  // Adding (.) to ensure ifacename compatibility when duplicated iface-names
  const interfaceName = `${ifacename}.`;
  try {
    const connectionDnsSuffix = interfaces
      .filter((iface) => {
        return interfaceName.includes(`${iface.name}.`);
      })
      .map((iface) => iface.dnsSuffix);
    if (connectionDnsSuffix[0]) {
      dnsSuffix = connectionDnsSuffix[0];
    }
    if (!dnsSuffix) {
      dnsSuffix = '';
    }
    return dnsSuffix;
  } catch {
    return 'Unknown';
  }
};

const getWindowsWiredProfilesInformation = async () => {
  try {
    const { stdout } = await exec('netsh lan show profiles', execOptsWin);
    const profileList = stdout.split('\r\nProfile on interface');
    return profileList;
  } catch (error: any) {
    if (error.code === 1 && (error.stdout || '').includes('AutoConfig')) {
      return 'Disabled';
    }
    return [];
  }
};

const getWindowsWirelessIfaceSSID = async (interfaceName: string) => {
  try {
    const { stdout } = await execFile('netsh', ['wlan', 'show', 'interface', `name=${sanitizeString(interfaceName)}`], execOptsWin);
    const SSID =
      String(stdout)
        .split('\r\n')
        .find((l) => l.includes('SSID')) || '';
    const parseSSID = (SSID.split(':').pop() || '').trim();
    return parseSSID;
  } catch {
    return 'Unknown';
  }
};

const getWindowsIEEE8021x = async (connectionType: string, iface: string, interfaces: any) => {
  const i8021x = {
    state: 'Unknown',
    protocol: 'Unknown'
  };

  if (interfaces === 'Disabled') {
    i8021x.state = 'Disabled';
    i8021x.protocol = 'Not defined';
    return i8021x;
  }

  if (connectionType === 'wired' && interfaces.length > 0) {
    try {
      // Get 802.1x information by interface name
      const iface8021xInfo = interfaces.find((element: string) => {
        return element.includes(`${iface}\r\n`);
      });
      const arrayIface8021xInfo = iface8021xInfo.split('\r\n');
      const state8021x = arrayIface8021xInfo.find((element: string) => {
        return element.includes('802.1x');
      });

      if (state8021x.includes('Disabled')) {
        i8021x.state = 'Disabled';
        i8021x.protocol = 'Not defined';
      } else if (state8021x.includes('Enabled')) {
        const protocol8021x = arrayIface8021xInfo.find((element: string) => {
          return element.includes('EAP');
        });
        i8021x.protocol = protocol8021x.split(':').pop();
        i8021x.state = 'Enabled';
      }
    } catch {
      return i8021x;
    }
  } else if (connectionType === 'wireless') {
    let i8021xState = '';
    let i8021xProtocol = '';
    try {
      const SSID = await getWindowsWirelessIfaceSSID(iface);
      if (SSID !== 'Unknown') {
        const { stdout } = await execFile('netsh', ['wlan', 'show', 'profiles', sanitizeString(SSID)], execOptsWin);
        const profiles = String(stdout).split('\r\n');
        i8021xState = (profiles.find((l: string) => l.indexOf('802.1X') >= 0) || '').trim();
        i8021xProtocol = (profiles.find((l: string) => l.indexOf('EAP') >= 0) || '').trim();
      }

      if (i8021xState.includes(':') && i8021xProtocol.includes(':')) {
        let parts = i8021xState.split(':');
        i8021x.state = parts[parts.length - 1];
        parts = i8021xProtocol.split(':');
        i8021x.protocol = parts[parts.length - 1];
      }
    } catch (error: any) {
      if (error.code === 1 && (error.stdout || '').includes('AutoConfig')) {
        i8021x.state = 'Disabled';
        i8021x.protocol = 'Not defined';
      }
      return i8021x;
    }
  }

  return i8021x;
};

export const networkInterfaces = async (filter = '', rescan = true): Promise<NetworkInterfaceData[]> => {
  await nextTick();
  const interfaces: any = osNetworkInterfaces();
  if (JSON.stringify(interfaces) === JSON.stringify(_interfaces) && !rescan) {
    return filterDefaultInterface(_networkInterfaces, filter);
  }
  // concurrent calls share one scan - the cache only counts as valid once it is filled
  return filterDefaultInterface(await shareInflight('networkInterfaces', () => scanInterfaces(interfaces)), filter);
};

const scanInterfaces = async (interfaces: any): Promise<NetworkInterfaceData[]> => {
  const result: NetworkInterfaceData[] = [];
  // adapters unknown to node are added below - the cache check compares with the plain node list
  const nodeInterfaces = cloneObj(interfaces);

  try {
    const defaultInterface = await networkInterfaceDefault();
    const [nics, dnsServers]: [any, { [iface: string]: string[] }] = await Promise.all([getWindowsNics(), getWindowsDnsServers()]);
    // adapters are matched by connection name - the same MAC can belong to several adapters, e.g. a docking station mirroring it (#762)
    nics.forEach((nic: any) => {
      const name = nic.iface || nic.name;
      if (name && !Object.keys(interfaces).some((key) => key.toLowerCase() === name.toLowerCase())) {
        interfaces[name] = [{ mac: nic.mac }];
      }
    });

    const nics8021xInfo = await getWindowsWiredProfilesInformation();
    const dnsSuffixes = await getWindowsDNSsuffixes();

    for (const dev in interfaces) {
      const ifaceSanitized = sanitizeString(dev);

      let iface = dev;
      let ip4 = '';
      let ip4subnet = '';
      let ip6 = '';
      let ip6subnet = '';
      let mac = '';
      let speed = 0;
      let operstate = 'down';
      let dhcp = false;
      let gateway = '';
      let vendor = '';
      let model = '';
      let dnsSuffix = '';
      let ieee8021xAuth = '';
      let ieee8021xState = '';
      let type = '';

      let ifaceName = dev;
      (interfaces[dev] || []).forEach((details: any) => {
        if (details.family === 'IPv4' || details.family === 4) {
          if (!ip4 || (isLinkLocal(ip4) && !isLinkLocal(details.address))) {
            ip4 = details.address;
            ip4subnet = details.netmask;
          }
        }
        if (details.family === 'IPv6' || details.family === 6) {
          if (!ip6 || (isLinkLocal(ip6) && !isLinkLocal(details.address))) {
            ip6 = details.address;
            ip6subnet = details.netmask;
          }
        }
        mac = details.mac;
      });

      dnsSuffix = getWindowsIfaceDNSsuffix(dnsSuffixes.interfaces, ifaceSanitized);
      // connection name first, MAC only as a fallback - MACs are not unique across adapters (#762)
      const detail =
        nics.find((nic: any) => (nic.iface || '').toLowerCase() === dev.toLowerCase() || (nic.name || '').toLowerCase() === dev.toLowerCase()) ||
        (mac ? nics.find((nic: any) => nic.mac === mac) : undefined);
      if (detail) {
        iface = detail.iface || iface;
        ifaceName = detail.name;
        dhcp = detail.dhcp;
        gateway = detail.gateway;
        vendor = detail.vendor;
        model = detail.model;
        operstate = detail.operstate;
        speed = operstate === 'up' ? detail.speed : 0;
        type = detail.type;
        if (!mac) {
          mac = detail.mac;
        }
      }

      if (
        dev.toLowerCase().indexOf('wlan') >= 0 ||
        ifaceName.toLowerCase().indexOf('wlan') >= 0 ||
        ifaceName.toLowerCase().indexOf('802.11n') >= 0 ||
        ifaceName.toLowerCase().indexOf('wireless') >= 0 ||
        ifaceName.toLowerCase().indexOf('wi-fi') >= 0 ||
        ifaceName.toLowerCase().indexOf('wifi') >= 0
      ) {
        type = 'wireless';
      }

      const IEEE8021x = await getWindowsIEEE8021x(type, ifaceSanitized, nics8021xInfo);
      ieee8021xAuth = IEEE8021x.protocol;
      ieee8021xState = IEEE8021x.state;
      let internal = interfaces[dev] && (interfaces[dev] || [])[0] ? (interfaces[dev] || [])[0].internal : false;
      if (dev.toLowerCase().indexOf('loopback') > -1 || ifaceName.toLowerCase().indexOf('loopback') > -1) {
        internal = true;
      }
      const virtual = internal ? false : testVirtualNic(dev, ifaceName, mac);
      result.push({
        ...initNetworkInterface,
        bridgeMembers: [],
        iface,
        ifaceName,
        vendor,
        model,
        default: iface === defaultInterface,
        ip4,
        ip4subnet,
        ip6,
        ip6subnet,
        gateway,
        mac,
        internal,
        virtual,
        operstate,
        type,
        speed,
        dhcp,
        dnsSuffix,
        dnsServers: dnsServers[dev.toLowerCase()] || [],
        ieee8021xAuth,
        ieee8021xState
      });
    }
  } catch {}
  _interfaces = nodeInterfaces;
  _networkInterfaces = result;
  return result;
};
