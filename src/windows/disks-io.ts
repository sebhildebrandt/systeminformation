import { cloneObj, nextTick, toInt } from '../common';
import { initDiskIo } from '../common/defaults';
import { _disk_io, cachedDiskIO, calcDiskIO, type DiskCounters } from '../common/filesys';
import type { DisksIOData } from '../common/types';
import { ps, psArray } from '../common/windows';

// instance names are '<disk number> <drive letters>', e.g. '0 C: D:' or '1'
export const parseDiskCounters = (data: any[]): DiskCounters[] =>
  data
    .filter((disk) => disk?.Name && disk.Name !== '_Total')
    .map((disk) => {
      const name = String(disk.Name);
      const index = name.match(/^\d+/);
      return {
        name,
        device: index ? `\\\\.\\PHYSICALDRIVE${index[0]}` : '',
        rIO: toInt(disk.DiskReadsPersec),
        wIO: toInt(disk.DiskWritesPersec),
        rx: toInt(disk.DiskReadBytesPersec),
        wx: toInt(disk.DiskWriteBytesPersec),
        // base: timestamp of the idle counter, both in 100ns ticks
        busyTime: disk.PercentIdleTime != null && disk.PercentIdleTime_Base ? (toInt(disk.PercentIdleTime_Base) - toInt(disk.PercentIdleTime)) / 10000 : null
      };
    });

export const disksIO = async (): Promise<DisksIOData> => {
  await nextTick();
  if ((_disk_io && !_disk_io.ms) || (_disk_io?.ms && Date.now() - _disk_io.ms >= 500)) {
    const defaults = cloneObj(initDiskIo);
    try {
      // raw perf counters: *Persec hold cumulative operation counts, Percent*Time cumulative busy time in 100ns ticks
      const instances = psArray(
        await ps.exec(
          'Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk | Select-Object Name,DiskReadsPersec,DiskWritesPersec,DiskReadBytesPersec,DiskWriteBytesPersec,PercentDiskReadTime,PercentDiskWriteTime,PercentDiskTime,PercentIdleTime,PercentIdleTime_Base | ConvertTo-Json'
        )
      );
      const data = instances.find((disk) => disk?.Name === '_Total');
      if (!data) {
        return defaults;
      }
      const rIO = toInt(data.DiskReadsPersec);
      const wIO = toInt(data.DiskWritesPersec);
      const rWaitTime = toInt(data.PercentDiskReadTime) / 10000;
      const wWaitTime = toInt(data.PercentDiskWriteTime) / 10000;
      const tWaitTime = toInt(data.PercentDiskTime) / 10000;
      return calcDiskIO(rIO, wIO, rWaitTime, wWaitTime, tWaitTime, null, parseDiskCounters(instances));
    } catch {
      return defaults;
    }
  } else {
    return cachedDiskIO();
  }
};
