import { plistParser } from './../common/darwin';
import { cloneObj, nextTick } from '../common';
import { exec } from '../common/exec';
import { initBios } from '../common/defaults';

export const bios = async () => {
  await nextTick();
  const defaults = cloneObj(initBios);
  let bootRomVersion: string | null = initBios.version;
  try {
    const { stdout } = await exec('system_profiler SPHardwareDataType -xml');
    const hardwareData = plistParser(stdout);
    if (hardwareData && hardwareData.length) {
      bootRomVersion = hardwareData[0].boot_rom_version;
      bootRomVersion = bootRomVersion ? bootRomVersion.split('(')[0].trim() : null;
    }
  } catch {}
  return {
    ...defaults,
    vendor: 'Apple Inc.',
    version: bootRomVersion
  };
};
