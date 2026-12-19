import { nextTick } from '../common';
import { plistParser, spItems, USB_DATA_TYPES } from '../common/darwin';
import { exec } from '../common/exec';
import { manufacturedApple, usbDarwinType } from '../common/mappings';
import type { CameraData } from './../common/types';

const parseCamera = (data: any[]): CameraData[] => {
  const result: CameraData[] = [];
  data.forEach((element) => {
    const modelId: string = element['spcamera_model-id'] || '';
    result.push({
      name: element._name || '',
      vendor: element.manufacturer || manufacturedApple(element._name) || '',
      model: element.model || (modelId !== element._name ? modelId : ''),
      serial: element.serial || '',
      connection: /^(iPhone|iPad)/.test(modelId) ? 'continuity' : 'internal'
    });
  });
  return result;
};

const parseUsb = (data: any): CameraData[] => {
  const result: CameraData[] = [];
  data.forEach((part: any) => {
    if (part._items) {
      part._items.forEach((usb: any) => {
        if (usbDarwinType(usb._name).toLowerCase().includes('camera')) {
          result.push({
            name: usb._name || '',
            vendor: usb.manufacturer || '',
            model: `${usb.product_id}`,
            serial: usb.serial || '',
            connection: 'usb'
          });
        }
      });
    }
  });
  return result;
};

export const camera = async (): Promise<CameraData[]> => {
  await nextTick();

  try {
    const { stdout } = await exec('system_profiler SPCameraDataType SPUSBDataType SPUSBHostDataType -xml');
    const data = plistParser(stdout, false);
    const cameraData = spItems(data, 'SPCameraDataType');
    const usbData = spItems(data, USB_DATA_TYPES);
    let result = parseCamera(cameraData);
    result = result.concat(parseUsb(usbData));
    return result;
  } catch {
    return [];
  }
};
