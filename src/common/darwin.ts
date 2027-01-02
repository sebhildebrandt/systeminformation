import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { MAX_BUFFER_SIZE } from './const';
import { parseDateUnix } from './datetime';
import { exec, shareInflight } from './exec';
import { usbVendor } from './mappings';
import type { UserData } from './types';

export const darwinXcodeExists = async () => {
  const results = await Promise.allSettled([
    access('/Library/Developer/CommandLineTools/usr/bin/', constants.F_OK),
    access('/Applications/Xcode.app/Contents/Developer/Tools', constants.F_OK),
    access('/Library/Developer/Xcode/', constants.F_OK)
  ]);

  // If at least one path fulfilled the promise xcode is installed
  return results.find((result) => result.status === 'fulfilled') !== undefined;
};

const isProtoKey = (key: string) => key === '__proto__' || key === 'constructor' || key === 'prototype';

// macOS 26 moved the USB device tree from SPUSBDataType to SPUSBHostDataType,
// so USB sections are requested (and read) under both names.
// system_profiler security mode, e.g. spairport_security_mode_wpa2_personal - the transition mode is
// spelled pairport_security_mode_wpa3_transition by macOS, so only the part after the prefix counts
export const darwinWifiSecurity = (securityMode: string): string => {
  const mode = String(securityMode || '').split('security_mode_')[1] || '';
  const eap = mode.includes('enterprise') ? ' EAP' : '';
  switch (true) {
    case mode.startsWith('wep'):
      return 'WEP';
    case mode.startsWith('wpa3_transition'):
      return 'WPA2/WPA3';
    case mode.startsWith('wpa3'):
      return `WPA3${eap}`;
    case mode.startsWith('wpa2') && mode.includes('mixed'):
      return `WPA/WPA2${eap}`;
    case mode.startsWith('wpa2'):
      return `WPA2${eap}`;
    case mode.startsWith('wpa'):
      return `WPA${eap}`;
    default:
      return '';
  }
};

export const USB_DATA_TYPES = ['SPUSBDataType', 'SPUSBHostDataType'];

// '0x046d  (Logitech Inc.)', '0x05AC', 'apple_vendor_id' - 0 = unknown
export const darwinVendorId = (value: any): string => {
  if (value === 'apple_vendor_id') {
    return '05ac';
  }
  const id = parseInt((/^0x([0-9a-f]+)/i.exec(value) || [])[1], 16);
  return id ? id.toString(16).padStart(4, '0') : '';
};

// Picks the _items of the given system_profiler data types (order preserved, missing types skipped).
export const spItems = (data: any, dataTypes: string | string[]): any[] => {
  const types = Array.isArray(dataTypes) ? dataTypes : [dataTypes];
  const result: any[] = [];
  if (!Array.isArray(data)) {
    return result;
  }
  for (const dataType of types) {
    const section = data.find((s: any) => s && s._dataType === dataType);
    if (section && Array.isArray(section._items)) {
      result.push(...section._items);
    }
  }
  return result;
};

// all USB devices of a system_profiler result, including those behind hubs
export const darwinUsbTree = (data: any): any[] => {
  const flatten = (items: any): any[] => (Array.isArray(items) ? items.flatMap((item) => [item, ...flatten(item?._items)]) : []);
  return spItems(data, USB_DATA_TYPES).flatMap((bus) => flatten(bus?._items));
};

// SPUSBHostDataType (macOS 26 and newer) also uses other field names
export const darwinUsbDevice = (usb: any) => {
  const vendorId = darwinVendorId(usb.vendor_id || usb.USBDeviceKeyVendorID);
  const serial = usb.serial_num || usb.USBDeviceKeySerialNumber || '';
  return {
    name: (usb._name || '').trim(),
    vendor: (usb.manufacturer || usb.USBDeviceKeyVendorName || '').trim() || usbVendor(vendorId),
    vendorId,
    model: usb.product_id || usb.USBDeviceKeyProductID || '',
    serial: serial === 'Not Provided' ? '' : serial,
    connection: 'usb'
  };
};

// plist strings are XML escaped (e.g. the "<redacted>" SSID of macOS 14+ without location permission)
const XML_ENTITIES: { [entity: string]: string } = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const decodeXmlEntities = (value: string) =>
  value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      return String.fromCodePoint(parseInt(lower.slice(2), 16));
    }
    if (lower.startsWith('#')) {
      return String.fromCodePoint(parseInt(lower.slice(1), 10));
    }
    return XML_ENTITIES[lower] ?? match;
  });

// malformed input makes the parser run into undefined - null for the callers, like no plist at all
export const plistParser = (xmlStr: string, items = true) => {
  try {
    return plistParse(xmlStr, items);
  } catch {
    return null;
  }
};

// takes several seconds - wifiNetworks() and wifiConnections() share one run
export const airportProfile = async () => {
  const { stdout } = await shareInflight('airportProfile', () => exec('system_profiler SPNetworkDataType SPAirPortDataType -xml 2>/dev/null'));
  const sections: any = plistParser(stdout.toString(), false);
  const items = (type: string) => (sections[0]._SPCommandLineArguments.includes(type) ? sections[0] : sections[1])._items;
  return { services: items('SPNetworkDataType'), interfaces: items('SPAirPortDataType')[0].spairport_airport_interfaces };
};

const plistParse = (xmlStr: string, items: boolean) => {
  const tags = ['array', 'dict', 'key', 'string', 'integer', 'date', 'real', 'data', 'boolean', 'arrayEmpty'];
  const startStr = '<plist version';

  let pos = xmlStr.indexOf(startStr);
  // no plist at all (empty or broken output) - as in v5
  if (pos < 0) {
    return null;
  }
  xmlStr = xmlStr.replace(/<(string|data|dict)\/>/g, '<$1></$1>');
  const len = xmlStr.length;
  while (xmlStr[pos] !== '>' && pos < len) {
    pos++;
  }

  let depth = 0;
  let inTagStart = false;
  let inTagContent = false;
  let inTagEnd = false;
  let metaData: any = [];
  metaData = [{ tagStart: '', tagEnd: '', tagContent: '', key: '', data: null }];
  let c = '';
  let cn = xmlStr[pos];

  while (pos < len) {
    c = cn;
    if (pos + 1 < len) {
      cn = xmlStr[pos + 1];
    }
    if (c === '<') {
      inTagContent = false;
      if (cn === '/') {
        inTagEnd = true;
      } else if (metaData[depth].tagStart) {
        metaData[depth].tagContent = '';
        if (!metaData[depth].data) {
          metaData[depth].data = metaData[depth].tagStart === 'array' ? [] : {};
        }
        depth++;
        metaData.push({
          tagStart: '',
          tagEnd: '',
          tagContent: '',
          key: null,
          data: null
        });
        inTagStart = true;
        inTagContent = false;
      } else if (!inTagStart) {
        inTagStart = true;
      }
    } else if (c === '>') {
      if (metaData[depth].tagStart === 'true/') {
        inTagStart = false;
        inTagEnd = true;
        metaData[depth].tagStart = '';
        metaData[depth].tagEnd = '/boolean';
        metaData[depth].data = true;
      }
      if (metaData[depth].tagStart === 'false/') {
        inTagStart = false;
        inTagEnd = true;
        metaData[depth].tagStart = '';
        metaData[depth].tagEnd = '/boolean';
        metaData[depth].data = false;
      }
      if (metaData[depth].tagStart === 'array/') {
        inTagStart = false;
        inTagEnd = true;
        metaData[depth].tagStart = '';
        metaData[depth].tagEnd = '/arrayEmpty';
        metaData[depth].data = [];
      }
      if (inTagContent) {
        inTagContent = false;
      }
      if (inTagStart) {
        inTagStart = false;
        inTagContent = true;
        if (metaData[depth].tagStart === 'array') {
          metaData[depth].data = [];
        }
        if (metaData[depth].tagStart === 'dict') {
          metaData[depth].data = {};
        }
      }
      if (inTagEnd) {
        inTagEnd = false;
        if (metaData[depth].tagEnd && tags.indexOf(metaData[depth].tagEnd.substr(1)) >= 0) {
          // tagStart is still set for empty containers - handled like plain values
          if (!metaData[depth].tagStart && (metaData[depth].tagEnd === '/dict' || metaData[depth].tagEnd === '/array')) {
            if (depth > 1 && metaData[depth - 2].tagStart === 'array') {
              metaData[depth - 2].data.push(metaData[depth - 1].data);
            }
            if (depth > 1 && metaData[depth - 2].tagStart === 'dict' && !isProtoKey(metaData[depth - 1].key)) {
              metaData[depth - 2].data[metaData[depth - 1].key] = metaData[depth - 1].data;
            }
            depth--;
            metaData.pop();
            metaData[depth].tagContent = '';
            metaData[depth].tagStart = '';
            metaData[depth].tagEnd = '';
          } else {
            if (metaData[depth].tagEnd === '/key' && metaData[depth].tagContent) {
              metaData[depth].key = decodeXmlEntities(metaData[depth].tagContent);
            } else {
              if (metaData[depth].tagEnd === '/real' && metaData[depth].tagContent) {
                metaData[depth].data = parseFloat(metaData[depth].tagContent) || 0;
              }
              if (metaData[depth].tagEnd === '/integer' && metaData[depth].tagContent) {
                metaData[depth].data = parseInt(metaData[depth].tagContent, 10) || 0;
              }
              if (['/string', '/date', '/data'].includes(metaData[depth].tagEnd)) {
                metaData[depth].data = decodeXmlEntities(metaData[depth].tagContent);
              }
              if (metaData[depth].tagEnd === '/boolean') {
                metaData[depth].data = metaData[depth].tagContent || false;
              }
              if (metaData[depth].tagEnd === '/arrayEmpty') {
                metaData[depth].data = metaData[depth].tagContent || [];
              }
              if (depth > 0 && metaData[depth - 1].tagStart === 'array') {
                metaData[depth - 1].data.push(metaData[depth].data);
              }
              if (depth > 0 && metaData[depth - 1].tagStart === 'dict' && !isProtoKey(metaData[depth].key)) {
                metaData[depth - 1].data[metaData[depth].key] = metaData[depth].data;
              }
            }
            metaData[depth].tagContent = '';
            metaData[depth].tagStart = '';
            metaData[depth].tagEnd = '';
          }
        }
        metaData[depth].tagEnd = '';
        inTagStart = false;
        inTagContent = false;
      }
    } else {
      if (inTagStart) {
        metaData[depth].tagStart += c;
      }
      if (inTagEnd) {
        metaData[depth].tagEnd += c;
      }
      if (inTagContent) {
        metaData[depth].tagContent += c;
      }
    }
    pos++;
  }
  return items && metaData[0].data?.length && metaData[0].data[0]._items ? metaData[0].data[0]._items : metaData[0].data;
};

const strIsNumeric = (str: any) => {
  return typeof str === 'string' && !Number.isNaN(Number(str)) && !Number.isNaN(parseFloat(str));
};

export const plistReader = (output: string) => {
  const lines = output.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf(' = ') >= 0) {
      const lineParts = lines[i].split(' = ');
      lineParts[0] = lineParts[0].trim();
      if (!lineParts[0].startsWith('"')) {
        lineParts[0] = `"${lineParts[0]}"`;
      }
      lineParts[1] = lineParts[1].trim();
      if (lineParts[1].indexOf('"') === -1 && lineParts[1].endsWith(';')) {
        const valueString = lineParts[1].substring(0, lineParts[1].length - 1);
        if (!strIsNumeric(valueString)) {
          lineParts[1] = `"${valueString}";`;
        }
      }
      if (lineParts[1].indexOf('"') >= 0 && lineParts[1].endsWith(';')) {
        const valueString = lineParts[1].substring(0, lineParts[1].length - 1).replace(/"/g, '');
        if (strIsNumeric(valueString)) {
          lineParts[1] = `${valueString};`;
        }
      }
      lines[i] = lineParts.join(' : ');
    }
    lines[i] = lines[i].replace(/\(/g, '[').replace(/\)/g, ']').replace(/;/g, ',').trim();
    if (lines[i].startsWith('}') && lines[i - 1] && lines[i - 1].endsWith(',')) {
      lines[i - 1] = lines[i - 1].substring(0, lines[i - 1].length - 1);
    }
  }
  output = lines.join('');
  let obj = {};
  try {
    obj = JSON.parse(output);
  } catch {}
  return obj;
};

export const parseUsersDarwin = (data: string): UserData[] => {
  const lines = data.split('\n');

  const result: UserData[] = [];
  const result_who: UserData[] = [];
  const result_w: any = {};
  let who_line: any = [];

  let is_whopart = true;
  lines.forEach((line) => {
    if (line === '---') {
      is_whopart = false;
    } else if (line.trim()) {
      const l = line.replace(/ +/g, ' ').split(' ');

      // who part
      if (is_whopart) {
        const dt = `${l[2]} ${l[3]}`;
        result_who.push({
          user: l[0],
          tty: l[1],
          date: parseDateUnix(dt),
          time: l[4],
          ip: null,
          command: null
        });
      } else {
        // w part
        // split by w_pos
        result_w.user = l[0];
        result_w.tty = l[1];
        result_w.ip = l[2] !== '-' ? l[2] : '';
        result_w.command = l.slice(5, 1000).join(' ').replace(/^-/, '');
        // find corresponding 'who' line
        who_line = result_who.filter((obj) => {
          return obj.user.substring(0, 10) === result_w.user.substring(0, 10) && (obj.tty?.substring(3, 1000) === result_w.tty || obj.tty === result_w.tty);
        });
        if (who_line.length === 1) {
          result.push({
            user: who_line[0].user,
            tty: who_line[0].tty,
            date: who_line[0].date,
            time: who_line[0].time,
            ip: result_w.ip,
            command: result_w.command
          });
        }
      }
    }
  });
  return result;
};

// "Statistics" = {"Operations (Write)"=1,"Bytes (Read)"=2,...} of every block storage driver - read by key,
// the order is a dictionary order macOS does not guarantee. The BSD name belongs to the media below the
// driver. disksIO() and fsStats() share one ioreg call
export const parseIoregBlockStatistics = (stdout: string) => {
  const result: { bsdName: string; stats: Record<string, number> }[] = [];
  for (const line of stdout.split('\n')) {
    if (line.includes('"Statistics" = {')) {
      const stats: Record<string, number> = {};
      for (const [, key, value] of line.matchAll(/"([^"]+)"=(\d+)/g)) {
        stats[key] = Number(value);
      }
      result.push({ bsdName: '', stats });
    } else if (result.length) {
      const name = line.match(/"BSD Name" = "([^"]+)"/);
      if (name) {
        result[result.length - 1].bsdName = name[1];
      }
    }
  }
  return result;
};

export const ioregBlockStatistics = () =>
  shareInflight('ioregBlockStatistics', async () => {
    const { stdout } = await exec('ioreg -c IOBlockStorageDriver -r -l -w0 -d 2', { maxBuffer: MAX_BUFFER_SIZE });
    return parseIoregBlockStatistics(stdout.toString());
  });
