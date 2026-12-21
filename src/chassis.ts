import { cloneObj } from './common';
import { ANDROID, DARWIN, FREEBSD, LINUX, NETBSD, OPENBSD, WINDOWS } from './common/const';
import type { ChassisData } from './common/types';

export const chassis = async (): Promise<ChassisData> => {
  switch (true) {
    case LINUX || ANDROID || FREEBSD || NETBSD || OPENBSD:
      return (await import('./linux/chassis.js')).chassis();
    case DARWIN:
      return (await import('./darwin/chassis.js')).chassis();
    case WINDOWS:
      return (await import('./windows/chassis.js')).chassis();
    default:
      return cloneObj((await import('./common/defaults.js')).initChassis);
  }
};
