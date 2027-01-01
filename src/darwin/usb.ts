import { cloneObj, nextTick } from '../common';
import { initUsbResult } from '../common/defaults';
import { exec } from '../common/exec';
import { usbDarwinType } from '../common/mappings';
import type { UsbData } from '../common/types';

const ioregValue = (node: string, key: string): string => (new RegExp(`^[ |]*"${key}" = "?(.*?)"?$`, 'm').exec(node)?.[1] || '').trim();

export const parseUsb = (stdout: string): UsbData[] => {
  const result: UsbData[] = [];
  for (const node of stdout.toString().split(' +-o ').slice(1)) {
    const name = ioregValue(node, 'kUSBProductString') || ioregValue(node, 'USB Product Name');
    if (!name) {
      continue;
    }
    const vendor = ioregValue(node, 'kUSBVendorString') || ioregValue(node, 'USB Vendor Name') || null;
    const removable = (ioregValue(node, 'non-removable') || 'no').toLowerCase() === 'no';
    const builtIn = ioregValue(node, 'Built-In').toLowerCase() === 'yes';
    result.push({
      ...cloneObj(initUsbResult),
      id: Number(ioregValue(node, 'USB Address')) || null,
      name,
      type: usbDarwinType(name.toLowerCase() + (removable && !builtIn ? ' removable' : '')),
      removable,
      vendor,
      manufacturer: vendor,
      serialNumber: ioregValue(node, 'kUSBSerialNumberString') || null
    });
  }
  return result;
};

export const usb = async (): Promise<UsbData[]> => {
  await nextTick();
  try {
    const { stdout } = await exec('ioreg -p IOUSB -c AppleUSBRootHubDevice -w0 -l');
    return parseUsb(stdout);
  } catch {}
  return [];
};
