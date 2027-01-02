import { getValue, nextTick, toInt } from '../common';
import { MAX_BUFFER_SIZE } from '../common/const';
import { initFsOpenFiles } from '../common/defaults';
import { exec } from '../common/exec';
import { cloneObj } from '../common/index';
import { sysctlLines } from '../common/parse';
import type { FsOpenFilesData } from '../common/types';

export const fsOpenFiles = async (): Promise<FsOpenFilesData> => {
  await nextTick();
  try {
    const { stdout, stderr } = await exec('sysctl -i kern.maxfiles kern.num_files kern.open_files kern.openfiles', { maxBuffer: MAX_BUFFER_SIZE });
    if (!stderr) {
      const lines = sysctlLines(stdout);
      const max = toInt(getValue(lines, 'kern.maxfiles', ':'));
      const allocated = toInt(getValue(lines, 'kern.num_files', ':')) || toInt(getValue(lines, 'kern.open_files', ':')) || toInt(getValue(lines, 'kern.openfiles', ':'));
      return {
        max,
        allocated,
        available: max - allocated
      };
    }
  } catch {}
  return cloneObj(initFsOpenFiles);
};
