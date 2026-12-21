import { cloneObj } from './common';
import { DARWIN, FREEBSD, LINUX, NETBSD, OPENBSD, WINDOWS } from './common/const';
import { getUniqueMacAddresses } from './common/host';
import type { UuidData } from './common/types';

const uuidPlatform = async (): Promise<UuidData> => {
  switch (true) {
    case LINUX:
      return (await import('./linux/uuid.js')).uuid();
    case NETBSD || FREEBSD || OPENBSD:
      return (await import('./bsd/uuid.js')).uuid();
    case DARWIN:
      return (await import('./darwin/uuid.js')).uuid();
    case WINDOWS:
      return (await import('./windows/uuid.js')).uuid();
    default:
      return (await import('./common/defaults.js')).initUUID;
  }
};

export const uuid = async (): Promise<UuidData> => {
  // a copy: some platforms return the shared initUUID on errors - and macs read now, not at module load,
  // so adapters added later (USB, VPN) show up
  const result: UuidData = cloneObj(await uuidPlatform());
  result.macs = getUniqueMacAddresses();
  return result;
};
