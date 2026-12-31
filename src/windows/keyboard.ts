import { nextTick } from '../common';
import type { KeyboardData } from '../common/types';
import { hidConnection, hidId, hidSerial, hidVendor, ps, psArray } from '../common/windows';

// no real keyboards: button converter, Intel HID events, Goodix touch controller
const NO_KEYBOARD = /^HID\\(CONVERTEDDEVICE|INTC|GDIX)/i;

const parseKeyboard = (devices: any[]): KeyboardData[] =>
  devices
    .filter((data: any) => !NO_KEYBOARD.test(data.PNPDeviceID || data.DeviceID || ''))
    .map((data: any) => {
      const deviceId = data.PNPDeviceID || data.DeviceID || '';
      return {
        name: (data.Name || data.Description || '').trim(),
        ...hidVendor(deviceId),
        model: hidId(deviceId, 'PID'),
        serial: hidSerial(deviceId),
        connection: hidConnection(deviceId)
      };
    });

export const keyboard = async (): Promise<KeyboardData[]> => {
  await nextTick();
  try {
    const result = await ps.exec('@(Get-CimInstance Win32_Keyboard | Select-Object Name,Description,DeviceID,PNPDeviceID) | ConvertTo-Json -Depth 3');
    return parseKeyboard(psArray(result));
  } catch {
    return [];
  }
};
