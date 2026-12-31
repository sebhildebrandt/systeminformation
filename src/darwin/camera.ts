import { nextTick } from '../common';
import { darwinUsbDevice, darwinUsbTree, plistParser, spItems } from '../common/darwin';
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
      vendorId: '',
      model: element.model || (modelId !== element._name ? modelId : ''),
      serial: element.serial || '',
      connection: /^(iPhone|iPad)/.test(modelId) ? 'continuity' : 'internal'
    });
  });
  return result;
};

const parseUsb = (data: any): CameraData[] =>
  darwinUsbTree(data)
    .filter((usb) => usbDarwinType(usb._name || '') === 'Camera')
    .map(darwinUsbDevice);

export const camera = async (): Promise<CameraData[]> => {
  await nextTick();

  try {
    const { stdout } = await exec('system_profiler SPCameraDataType SPUSBDataType SPUSBHostDataType -xml');
    const data = plistParser(stdout, false);
    const cameraData = spItems(data, 'SPCameraDataType');
    let result = parseCamera(cameraData);
    result = result.concat(parseUsb(data));
    return result;
  } catch {
    return [];
  }
};
