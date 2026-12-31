import { nextTick } from '../common';
import { darwinUsbDevice, darwinUsbTree, darwinVendorId, plistParser, spItems } from '../common/darwin';
import { exec } from '../common/exec';
import { usbDarwinType } from '../common/mappings';
import type { BluetoothDeviceData, KeyboardData } from '../common/types';
import { parseBluetooth } from './bluetooth-devices';

const parseKeyboard = (data: any[]) => {
  const result: KeyboardData[] = [];
  data.forEach((element) => {
    result.push({
      name: element._name || '',
      vendor: element.f_manufacturer || '',
      vendorId: darwinVendorId(element.b_vendor_id),
      model: element.a_product_id || '',
      serial: element.d_serial_num || '',
      connection: 'internal'
    });
  });
  return result;
};

const parseUsb = (data: any): KeyboardData[] =>
  darwinUsbTree(data)
    .filter((usb) => usbDarwinType(usb._name || '') === 'Keyboard')
    .map(darwinUsbDevice);

const filterBluetooth = (data: BluetoothDeviceData[]): KeyboardData[] => {
  const result: KeyboardData[] = [];
  data.forEach((part: any) => {
    if (part.type.toLowerCase().includes('keyboard') && part.connected) {
      result.push({
        name: part.name || '',
        vendor: part.manufacturer || '',
        vendorId: '',
        model: '',
        serial: '',
        connection: 'bluetooth'
      });
    }
  });
  return result;
};

export const keyboard = async (): Promise<KeyboardData[]> => {
  await nextTick();

  try {
    const { stdout } = await exec('system_profiler SPSPIDataType SPUSBDataType SPUSBHostDataType SPBluetoothDataType -xml');
    const data = plistParser(stdout, false);
    const spiData = spItems(data, 'SPSPIDataType');
    const bluetoothData = spItems(data, 'SPBluetoothDataType');
    let result = parseKeyboard(spiData);
    result = result.concat(parseUsb(data));
    result = result.concat(filterBluetooth(parseBluetooth(bluetoothData)));
    return result;
  } catch {
    return [];
  }
};
