import { nextTick } from '../common';
import type { CameraData } from '../common/types';
import { hidId, hidSerial, ps, psArray } from '../common/windows';

const parseConnection = (deviceId: string): string => {
  const id = deviceId.toUpperCase();
  if (id.includes('BTHENUM') || id.startsWith('BTH')) {
    return 'bluetooth';
  }
  if (id.startsWith('USB')) {
    return 'usb';
  }
  if (id.startsWith('PCI')) {
    return 'pci';
  }
  return '';
};

const parseCamera = (devices: any[]): CameraData[] =>
  devices.map((data: any) => {
    const deviceId = data.DeviceID || '';
    return {
      name: (data.Name || '').trim(),
      // Manufacturer is the driver vendor (mostly Microsoft)
      vendor: hidId(deviceId, 'VID') || (data.Manufacturer || '').trim(),
      model: hidId(deviceId, 'PID'),
      serial: hidSerial(deviceId),
      connection: parseConnection(deviceId)
    };
  });

export const camera = async (): Promise<CameraData[]> => {
  await nextTick();
  try {
    const result = await ps.exec(
      "@(Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPClass -eq 'Camera' -or $_.PNPClass -eq 'Image' } | Select-Object Name,Manufacturer,DeviceID) | ConvertTo-Json -Depth 3"
    );
    return parseCamera(psArray(result));
  } catch {
    return [];
  }
};
