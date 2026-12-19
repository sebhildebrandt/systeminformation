import { cloneObj } from './common';
import { ANDROID, DARWIN, FREEBSD, LINUX, NETBSD, OPENBSD, SUNOS, WINDOWS } from './common/const';
import type { ProcessesData } from './common/types';

export const processes = async (): Promise<ProcessesData> => {
  switch (true) {
    case LINUX || FREEBSD || NETBSD || OPENBSD || DARWIN || SUNOS || ANDROID:
      return (await import('./linux/processes.js')).processes();
    case WINDOWS:
      return (await import('./windows/processes.js')).processes();
    default:
      return cloneObj((await import('./common/defaults.js')).initProcesses);
  }
};
