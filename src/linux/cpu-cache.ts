import { cloneObj, nextTick } from '../common';
import { execOptsLinux } from '../common/const';
import { initCpuCacheResult } from '../common/defaults';
import { exec } from '../common/exec';
import { parseCacheSize } from '../common/parse';

export const cpuCache = async () => {
  await nextTick();
  const result = cloneObj(initCpuCacheResult);
  try {
    const { stdout } = await exec('export LC_ALL=C; lscpu; unset LC_ALL', execOptsLinux);
    const lines = stdout.toString().split('\n');
    lines.forEach((line: string) => {
      const parts = line.split(':');
      if (parts[0].toUpperCase().indexOf('L1D CACHE') !== -1) {
        result.l1d = parseCacheSize(parts[1]);
      }
      if (parts[0].toUpperCase().indexOf('L1I CACHE') !== -1) {
        result.l1i = parseCacheSize(parts[1]);
      }
      if (parts[0].toUpperCase().indexOf('L2 CACHE') !== -1) {
        result.l2 = parseCacheSize(parts[1]);
      }
      if (parts[0].toUpperCase().indexOf('L3 CACHE') !== -1) {
        result.l3 = parseCacheSize(parts[1]);
      }
    });
    return result;
  } catch {
    return result;
  }
};
