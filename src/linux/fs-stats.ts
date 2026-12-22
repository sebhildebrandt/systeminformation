import { nextTick, toInt } from '../common';
import { execOptsLinux } from '../common/const';
import { initFsStats } from '../common/defaults';
import { exec } from '../common/exec';
import { procPath, readFileLines } from '../common/files';
import { _fs_speed, calcFsSpeed } from '../common/filesys';
import { cloneObj } from '../common/index';
import { sanitizeShellString } from '../common/security';
import type { FsStatsData } from '../common/types';

export const fsStats = async (): Promise<FsStatsData> => {
  await nextTick();
  if ((_fs_speed && !_fs_speed.ms) || (_fs_speed?.ms && Date.now() - _fs_speed.ms >= 500)) {
    const defaults = cloneObj(initFsStats);
    let stdout = '';
    let rx = 0;
    let wx = 0;

    try {
      ({ stdout } = await exec('lsblk -rno KNAME,FSTYPE,MOUNTPOINT 2>/dev/null', execOptsLinux));
      // mounted devices and ZFS pool members, no zvols
      const lines = stdout
        .toString()
        .split('\n')
        .filter((line: string) => (line.indexOf('/') >= 0 || / zfs_member( |$)/.test(line)) && !/^zd\d/.test(line));
      const fs_filter: any = [];
      lines.forEach((line: string) => {
        if (line !== '') {
          const lineParts = line.trim().split(' ');
          const dev = sanitizeShellString(lineParts[0] || '', true);
          if (dev && fs_filter.indexOf(dev) === -1) {
            fs_filter.push(dev);
          }
        }
      });

      try {
        (await readFileLines(procPath('diskstats'))).forEach((line) => {
          const lineParts = line.trim().split(/\s+/);
          if (fs_filter.indexOf(lineParts[2]) >= 0) {
            rx += toInt(lineParts[5]) * 512;
            wx += toInt(lineParts[9]) * 512;
          }
        });
        return calcFsSpeed(rx, wx);
      } catch {
        return defaults;
      }
    } catch {
      return defaults;
    }
  } else {
    return {
      ms: _fs_speed.last_ms,
      rx: _fs_speed.bytes_read,
      wx: _fs_speed.bytes_write,
      tx: _fs_speed.bytes_read + _fs_speed.bytes_write,
      rx_sec: _fs_speed.rx_sec,
      wx_sec: _fs_speed.wx_sec,
      tx_sec: _fs_speed.tx_sec
    };
  }
};
