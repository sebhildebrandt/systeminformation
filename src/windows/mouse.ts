import { nextTick } from '../common';
import type { MouseData } from '../common/types';
import { hidConnection, hidId, hidSerial, ps, psArray } from '../common/windows';

// Win32_PointingDevice.PointingType
const parseType = (pointingType: number, name: string): string => {
  if (pointingType === 7 || /touchpad|trackpad/i.test(name)) {
    return 'Trackpad';
  }
  if (pointingType === 4) {
    return 'Track Ball';
  }
  if (pointingType === 5) {
    return 'Track Point';
  }
  if (pointingType === 8) {
    return 'Touch Screen';
  }
  return 'Mouse';
};

const parseMouse = (devices: any[]): MouseData[] =>
  devices.map((data: any) => {
    const deviceId = data.PNPDeviceID || data.DeviceID || '';
    const name = (data.Name || data.Description || '').trim();
    return {
      name,
      type: parseType(parseInt(data.PointingType, 10) || 0, name),
      // Manufacturer is the driver vendor (mostly Microsoft)
      vendor: hidId(deviceId, 'VID') || (data.Manufacturer || '').trim(),
      model: hidId(deviceId, 'PID'),
      serial: hidSerial(deviceId),
      connection: hidConnection(deviceId)
    };
  });

export const mouse = async (): Promise<MouseData[]> => {
  await nextTick();
  try {
    const result = await ps.exec('@(Get-CimInstance Win32_PointingDevice | Select-Object Name,Description,Manufacturer,DeviceID,PNPDeviceID,PointingType) | ConvertTo-Json -Depth 3');
    return parseMouse(psArray(result));
  } catch {
    return [];
  }
};
