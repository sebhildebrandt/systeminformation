import { readFile } from 'node:fs/promises';
import * as path from 'node:path';

import { getValue, nextTick } from '../common';
import { execOptsLinux } from '../common/const';
import { exec, execSecure } from '../common/exec';
import { getFilesInPath } from '../common/files';
import { bluetoothTypeLabel } from '../common/mappings';
import type { BluetoothDeviceData } from '../common/types';

const parseBluetoothInfo = (lines: string[], macAddr1: string | null, macAddr2: string | null): BluetoothDeviceData => {
  const name = getValue(lines, 'name', '=');

  return {
    device: null,
    name: getValue(lines, 'name', '='),
    manufacturer: null,
    macDevice: macAddr1,
    macHost: macAddr2,
    batteryPercent: null,
    type: bluetoothTypeLabel(name.toLowerCase()),
    connected: false
  };
};

export const bluetoothDevices = async () => {
  await nextTick();
  const result: BluetoothDeviceData[] = [];
  const btFiles = await getFilesInPath('/var/lib/bluetooth/');
  for (const element of btFiles) {
    const filename = path.basename(element);
    const pathParts = element.split('/');
    const macAddr1 = pathParts.length >= 6 ? pathParts[pathParts.length - 2] : null;
    const macAddr2 = pathParts.length >= 7 ? pathParts[pathParts.length - 3] : null;
    if (filename === 'info') {
      try {
        const infoFile = await readFile(element, { encoding: 'utf8' });
        result.push(parseBluetoothInfo(infoFile.split('\n'), macAddr1, macAddr2));
      } catch {}
    }
  }
  // determine "connected" with hcitool con
  try {
    const { stdout } = await exec('hcitool con', execOptsLinux);
    const hdicon = stdout.toLowerCase();
    for (const element of result) {
      if (element.macDevice && String(element.macDevice).length > 10 && hdicon.indexOf(String(element.macDevice).toLowerCase()) >= 0) {
        element.connected = true;
      }
    }
  } catch {
    // hcitool is deprecated and missing on current distributions - ask bluez per device, unknown stays null
    for (const element of result) {
      const mac = String(element.macDevice || '');
      const info = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac) ? await execSecure('bluetoothctl', ['info', mac], { timeout: 3000 }) : '';
      const connected = getValue(info.split('\n'), 'Connected').toLowerCase();
      element.connected = connected === 'yes' ? true : connected === 'no' ? false : null;
    }
  }
  return result;
};
