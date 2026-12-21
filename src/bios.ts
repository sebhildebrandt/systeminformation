import { cloneObj } from './common';
import { ANDROID, DARWIN, FREEBSD, LINUX, NETBSD, OPENBSD, WINDOWS } from './common/const';
import type { BiosData } from './common/types';

export const bios = async (): Promise<BiosData> => {
  switch (true) {
    case LINUX || ANDROID || FREEBSD || NETBSD || OPENBSD:
      return (await import('./linux/bios.js')).bios();
    case DARWIN:
      return (await import('./darwin/bios.js')).bios();
    case WINDOWS:
      return (await import('./windows/bios.js')).bios();
    default:
      return cloneObj((await import('./common/defaults.js')).initBios);
  }
};
