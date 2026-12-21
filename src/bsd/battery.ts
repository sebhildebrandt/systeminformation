import { cloneObj, getValue, nextTick, toInt } from '../common';
import { initBatteryResult } from '../common/defaults';
import { execSave } from '../common/exec';
import type { BatteryData } from '../common/types';

export const battery = async (): Promise<BatteryData[]> => {
  await nextTick();
  const defaults = cloneObj(initBatteryResult);
  const { stdout } = await execSave('/sbin/sysctl -i hw.acpi.battery hw.acpi.acline');
  const lines = stdout.toString().split('\n');
  const batteries = toInt(`0${getValue(lines, 'hw.acpi.battery.units')}`);
  const percent = toInt(`0${getValue(lines, 'hw.acpi.battery.life')}`);
  // acline 1 = on AC power; battery.state is a bit mask: 1 discharging, 2 charging, 4 critical
  const acConnected = getValue(lines, 'hw.acpi.acline') === '1';
  const isCharging = (toInt(getValue(lines, 'hw.acpi.battery.state')) & 2) !== 0;
  return batteries > 0
    ? [
        {
          ...defaults,
          isCharging,
          acConnected,
          capacityUnit: 'unknown',
          percent: batteries ? percent : null
        }
      ]
    : [];
};
