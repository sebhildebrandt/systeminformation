import { cloneObj } from './common';
import { ANDROID, DARWIN, FREEBSD, LINUX, NETBSD, OPENBSD, WINDOWS } from './common/const';
import type { SystemData } from './common/types';

export const system = async (): Promise<SystemData> => {
  switch (true) {
    case LINUX || ANDROID || FREEBSD || NETBSD || OPENBSD:
      return (await import('./linux/system.js')).system();
    case DARWIN:
      return (await import('./darwin/system.js')).system();
    case WINDOWS:
      return (await import('./windows/system.js')).system();
    default:
      return cloneObj((await import('./common/defaults.js')).initSystem);
  }
};
