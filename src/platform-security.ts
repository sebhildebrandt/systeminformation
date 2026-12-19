import { cloneObj } from './common';
import { ANDROID, DARWIN, LINUX, WINDOWS } from './common/const';
import type { PlatformSecurityData } from './common/types';

export const platformSecurity = async (): Promise<PlatformSecurityData> => {
  switch (true) {
    case LINUX || ANDROID:
      return (await import('./linux/platform-security.js')).platformSecurity();
    case DARWIN:
      return (await import('./darwin/platform-security.js')).platformSecurity();
    case WINDOWS:
      return (await import('./windows/platform-security.js')).platformSecurity();
    default:
      return cloneObj((await import('./common/defaults.js')).initPlatformSecurity);
  }
};
