import { cloneObj, getValue, nextTick } from '../common';
import { initCpuCacheResult } from '../common/defaults';
import { execSave } from '../common/exec';
import { parseDmiSize } from '../common/parse';

export const cpuCache = async () => {
  await nextTick();
  const result = cloneObj(initCpuCacheResult);
  const { stdout } = await execSave('dmidecode -t 7');
  let cache: string[] = [];
  cache = stdout.split('Cache Information').splice(1);
  for (let i = 0; i < cache.length; i++) {
    const lines = cache[i].split('\n');
    const cacheTypeParts = getValue(lines, 'Socket Designation').toLowerCase().replace(' ', '-').split('-');
    const cacheType = cacheTypeParts.length ? cacheTypeParts[0] : '';
    const size = parseDmiSize(getValue(lines, 'Installed Size'));
    if (cacheType) {
      switch (true) {
        case cacheType === 'l1':
          result.l1d = size / 2;
          result.l1i = size / 2;
          break;
        case cacheType === 'l2':
          result.l2 = size;
          break;
        case cacheType === 'l3':
          result.l3 = size;
      }
    }
  }
  return result;
};
