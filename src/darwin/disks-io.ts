import { nextTick } from '../common';
import { ioregBlockStatistics } from '../common/darwin';
import { initDiskIo } from '../common/defaults';
import { _disk_io, cachedDiskIO, calcDiskIO, type DiskCounters } from '../common/filesys';
import { cloneObj } from '../common/index';
import type { DisksIOData } from '../common/types';

export const disksIO = async (): Promise<DisksIOData> => {
  await nextTick();
  if ((_disk_io && !_disk_io.ms) || (_disk_io?.ms && Date.now() - _disk_io.ms >= 500)) {
    const defaults = cloneObj(initDiskIo);
    let rIO = 0;
    let wIO = 0;
    const rWaitTime = 0;
    const wWaitTime = 0;
    const tWaitTime = 0;
    const counters: DiskCounters[] = [];

    try {
      for (const { bsdName, stats } of await ioregBlockStatistics()) {
        rIO += stats['Operations (Read)'] || 0;
        wIO += stats['Operations (Write)'] || 0;
        // no name: empty card reader slot
        if (bsdName) {
          counters.push({
            name: bsdName,
            device: bsdName,
            rIO: stats['Operations (Read)'] || 0,
            wIO: stats['Operations (Write)'] || 0,
            rx: stats['Bytes (Read)'] || 0,
            wx: stats['Bytes (Write)'] || 0,
            busyTime: null
          });
        }
      }
      return calcDiskIO(rIO, wIO, rWaitTime, wWaitTime, tWaitTime, null, counters);
    } catch {
      return defaults;
    }
  } else {
    return cachedDiskIO();
  }
};
