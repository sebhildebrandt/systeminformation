import { nextTick } from '../common';
import { ioregBlockStatistics } from '../common/darwin';
import { initFsStats } from '../common/defaults';
import { _fs_speed, calcFsSpeed } from '../common/filesys';
import { cloneObj } from '../common/index';
import type { FsStatsData } from '../common/types';

export const fsStats = async (): Promise<FsStatsData> => {
  await nextTick();
  if ((_fs_speed && !_fs_speed.ms) || (_fs_speed?.ms && Date.now() - _fs_speed.ms >= 500)) {
    const defaults = cloneObj(initFsStats);
    let rx = 0;
    let wx = 0;
    try {
      for (const { stats } of await ioregBlockStatistics()) {
        rx += stats['Bytes (Read)'] || 0;
        wx += stats['Bytes (Write)'] || 0;
      }
      return calcFsSpeed(rx, wx);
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
