import { cloneObj, nextTick } from '../common';
import { plistParser } from './../common/darwin';
import { initBios } from '../common/defaults';
import { exec } from '../common/exec';

export const bios = async () => {
  await nextTick();
  const defaults = cloneObj(initBios);
  let bootRomVersion: string | null = initBios.version;
  try {
    const { stdout } = await exec('system_profiler SPHardwareDataType -xml');
    const hardwareData = plistParser(stdout);
    if (hardwareData?.length) {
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
