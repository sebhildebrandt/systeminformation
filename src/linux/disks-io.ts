import { readdir } from 'node:fs/promises';
import { nextTick, toInt } from '../common';
import { initDiskIo } from '../common/defaults';
import { readSysfs } from '../common/files';
import { _disk_io, cachedDiskIO, calcDiskIO, type DiskCounters } from '../common/filesys';
import { cloneObj } from '../common/index';
import { isSafePathSegment } from '../common/security';
import type { DisksIOData } from '../common/types';

let _diskCount = -1;

type SysBlockStat = { name: string; stats: number[] };

// nvme multipath: 'nvme0c1n1' is a hidden path of 'nvme0n1' without a /dev node. Older kernels only count
// on the paths, newer ones also on the disk itself
const mergeNvmePaths = (disks: SysBlockStat[]): SysBlockStat[] => {
  const diskOf = (name: string) => name.replace(/^(nvme\d+)c\d+(n\d+)$/, '$1$2');
  const isPath = ({ name }: SysBlockStat) => diskOf(name) !== name && disks.some((disk) => disk.name === diskOf(name));
  const paths = disks.filter(isPath);
  return disks
    .filter((disk) => !isPath(disk))
    .map((disk) => {
      const own = paths.filter((path) => diskOf(path.name) === disk.name);
      if (!own.length || disk.stats[0] || disk.stats[4]) {
        return disk;
      }
      return { name: disk.name, stats: disk.stats.map((_, index) => own.reduce((sum, path) => sum + path.stats[index], 0)) };
    });
};

export const disksIO = async (): Promise<DisksIOData> => {
  await nextTick();
  if ((_disk_io && !_disk_io.ms) || (_disk_io?.ms && Date.now() - _disk_io.ms >= 500)) {
    const defaults = cloneObj(initDiskIo);
    let rIO = 0;
    let wIO = 0;
    let rWaitTime = 0;
    let wWaitTime = 0;
    let tWaitTime = 0;
    let busyTime = 0;
    let diskCount = 0;
    const counters: DiskCounters[] = [];

    try {
      // skip virtual, rom and stacked devices
      const names = (await readdir('/sys/block')).filter((dev) => !/^(loop|ram|zram|dm-|md|sr|fd|nbd|zd)/.test(dev) && isSafePathSegment(dev));
      const lines = await Promise.all(names.map((dev) => readSysfs(`/sys/block/${dev}/stat`)));
      const disks = names.map((name, index) => ({ name, stats: lines[index].trim().split(/\s+/).map(toInt) })).filter((_, index) => lines[index]);

      // sum r/wIO of all disks to compute all disks IO
      for (const { name, stats } of mergeNvmePaths(disks)) {
        rIO += stats[0];
        wIO += stats[4];
        rWaitTime += stats[3];
        wWaitTime += stats[7];
        tWaitTime += stats[10];
        // io_ticks - the source of iostat %util, here averaged over all disks
        busyTime += stats[9];
        diskCount++;
        // sysfs writes '/' in device names as '!'; sectors are always 512 bytes here
        const devName = name.replace(/!/g, '/');
        counters.push({
          name: devName,
          device: `/dev/${devName}`,
          rIO: stats[0],
          wIO: stats[4],
          rx: stats[2] * 512,
          wx: stats[6] * 512,
          busyTime: stats[9]
        });
      }
      // a disk added or removed shifts the average - no valid delta for this interval
      if (diskCount !== _diskCount) {
        _disk_io.busyTime = null;
        _diskCount = diskCount;
      }
      return calcDiskIO(rIO, wIO, rWaitTime, wWaitTime, tWaitTime, diskCount ? busyTime / diskCount : null, counters);
    } catch {
      return defaults;
    }
  } else {
    return cachedDiskIO();
  }
};
