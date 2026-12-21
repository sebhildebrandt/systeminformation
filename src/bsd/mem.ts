import { getValue, nextTick } from '../common';
import { initMemData } from '../common/defaults';
import { execSave } from '../common/exec';

// swapinfo -k: "Device 1K-blocks Used Avail Capacity", one line per device, "Total" with more than one
export const parseSwapinfo = (stdout: string) => {
  let total = 0;
  let used = 0;
  for (const line of stdout.split('\n').slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 4 && parts[0] !== 'Total') {
      total += (parseInt(parts[1], 10) || 0) * 1024;
      used += (parseInt(parts[2], 10) || 0) * 1024;
    }
  }
  return { total, used };
};

export const mem = async () => {
  await nextTick();
  const defaults = initMemData();
  try {
    const { stdout } = await execSave(
      '/sbin/sysctl -i hw.realmem hw.physmem vm.stats.vm.v_page_count vm.stats.vm.v_wire_count vm.stats.vm.v_active_count vm.stats.vm.v_inactive_count vm.stats.vm.v_cache_count vm.stats.vm.v_free_count vm.stats.vm.v_page_size kstat.zfs.misc.arcstats.size kstat.zfs.misc.arcstats.c_min'
    );
    const lines = stdout.toString().split('\n');
    const pagesize = parseInt(getValue(lines, 'vm.stats.vm.v_page_size'), 10);
    // OpenBSD / NetBSD know neither -i nor vm.stats - keep the os.totalmem / freemem defaults
    if (Number.isNaN(pagesize)) {
      return defaults;
    }
    const inactive = (parseInt(getValue(lines, 'vm.stats.vm.v_inactive_count'), 10) || 0) * pagesize;
    // v_cache_count is gone on newer FreeBSD - sysctl -i then skips it
    const cache = (parseInt(getValue(lines, 'vm.stats.vm.v_cache_count'), 10) || 0) * pagesize;
    const free = parseInt(getValue(lines, 'vm.stats.vm.v_free_count'), 10) * pagesize;
    const buffcache = inactive + cache;
    let total = parseInt(getValue(lines, 'hw.realmem'), 10);
    if (Number.isNaN(total)) {
      total = parseInt(getValue(lines, 'hw.physmem'), 10);
    }
    if (Number.isNaN(total) || Number.isNaN(free)) {
      return defaults;
    }
    // the zfs ARC is wired memory the page counters report as used, but it is released on
    // demand down to c_min - without this `active` sits near total on a zfs host (#808).
    // sysctl -i skips both names on a system without zfs, leaving arc at 0
    const arcSize = parseInt(getValue(lines, 'kstat.zfs.misc.arcstats.size'), 10) || 0;
    const arcMin = parseInt(getValue(lines, 'kstat.zfs.misc.arcstats.c_min'), 10) || 0;
    const arc = Math.max(arcSize - arcMin, 0);
    const available = Math.min(total, buffcache + free + arc);
    const swap = parseSwapinfo((await execSave('swapinfo -k')).stdout);
    return {
      ...defaults,
      total,
      free,
      used: total - free,
      buffcache,
      available,
      active: total - available,
      swaptotal: swap.total,
      swapfree: swap.total - swap.used,
      swapused: swap.used
    };
  } catch {}
  return defaults;
};
