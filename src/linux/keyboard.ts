import { readFile } from 'node:fs/promises';
import { nextTick } from '../common';
import { parseBluetoothVendor, usbVendor } from '../common/mappings';
import type { KeyboardData } from '../common/types';

// wireless Logitech mice are also registered as a full keyboard (same device), real keyboards additionally report KEY_WAKEUP (143)
const isLogitechMouse = (vendor: string, handlers: string, key: string): boolean => {
  if (vendor !== '046d' || !key || !/[=\s]mouse\d+/.test(handlers)) {
    return false;
  }
  // bitmap words are 64 bit or 32 bit, lowest word last
  const words = key.split(/\s+/);
  const word = words[words.length - (words.some((w) => w.length > 8) ? 3 : 5)] || '';
  return (parseInt(word.slice(-4), 16) & 0x8000) === 0;
};

const parseKeyboard = (stdout: string): KeyboardData[] => {
  const result: KeyboardData[] = [];
  const blocks = stdout.split(/\n\s*\n/);
  blocks.forEach((block) => {
    let bus = '';
    let vendor = '';
    let product = '';
    let name = '';
    let serial = '';
    let handlers = '';
    let ev = '';
    let key = '';
    block.split('\n').forEach((line) => {
      if (line.startsWith('I:')) {
        bus = (line.match(/Bus=([0-9a-fA-F]+)/) || [])[1] || '';
        vendor = (line.match(/Vendor=([0-9a-fA-F]+)/) || [])[1] || '';
        product = (line.match(/Product=([0-9a-fA-F]+)/) || [])[1] || '';
      } else if (line.startsWith('N:')) {
        name = (line.match(/Name="(.*)"/) || [])[1] || '';
      } else if (line.startsWith('U:')) {
        serial = (line.split('=')[1] || '').trim();
      } else if (line.startsWith('H:')) {
        handlers = line;
      } else if (line.startsWith('B: EV=')) {
        ev = (line.split('=')[1] || '').trim();
      } else if (line.startsWith('B: KEY=')) {
        key = (line.split('=')[1] || '').trim();
      }
    });
    // real keyboards expose the `kbd` handler and support key auto-repeat (EV_REP, bit 20);
    // this excludes power/sleep buttons which also register a `kbd` handler
    const evMask = parseInt(ev, 16) || 0;
    const isKeyboard = handlers.split(/[=\s]+/).includes('kbd') && (evMask & 0x100000) !== 0;
    if (isKeyboard && !isLogitechMouse(vendor, handlers, key)) {
      const connection = bus === '0003' ? 'usb' : bus === '0005' ? 'bluetooth' : bus === '0011' || bus === '0019' ? 'internal' : '';
      result.push({
        name,
        vendor: connection === 'bluetooth' ? parseBluetoothVendor(vendor) : usbVendor(vendor),
        vendorId: vendor,
        model: product,
        serial,
        connection
      });
    }
  });
  return result;
};

export const keyboard = async (): Promise<KeyboardData[]> => {
  await nextTick();
  try {
    const stdout = (await readFile('/proc/bus/input/devices')).toString();
    return parseKeyboard(stdout);
  } catch {
    return [];
  }
};
