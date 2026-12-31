import { nextTick } from '../common';
import { darwinUsbDevice, darwinUsbTree, darwinVendorId, plistParser, spItems } from '../common/darwin';
import { exec } from '../common/exec';
import { usbDarwinType } from '../common/mappings';
import type { BluetoothDeviceData, MouseData } from '../common/types';
import { parseBluetooth } from './bluetooth-devices';

const parseKeyboard = (data: any[]) => {
  const result: MouseData[] = [];
  data.forEach((element) => {
    const usbType = usbDarwinType(element._name);
    result.push({
      name: element._name || '',
      type: usbType,
      vendor: element.f_manufacturer || '',
      vendorId: darwinVendorId(element.b_vendor_id),
      model: element.a_product_id || '',
      serial: element.d_serial_num || '',
      connection: 'internal'
    });
  });
  return result;
};

const parseUsb = (data: any): MouseData[] =>
  darwinUsbTree(data)
    .map((usb) => {
      const { name, ...device } = darwinUsbDevice(usb);
      return { name, type: usbDarwinType(name), ...device };
    })
    .filter((usb) => usb.type === 'Mouse' || usb.type === 'Trackpad');

const filterBluetooth = (data: BluetoothDeviceData[]): MouseData[] => {
  const result: MouseData[] = [];
  data.forEach((part: any) => {
    if ((part.type.toLowerCase().includes('mouse') || part.type.toLowerCase().includes('trackpad')) && part.connected) {
      result.push({
        name: part.name || '',
        type: part.type || '',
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

export const mouse = async (): Promise<MouseData[]> => {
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
