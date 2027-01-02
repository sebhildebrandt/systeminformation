import { toInt } from './index';
import type { ProcessCpuStatData, ProcStatData } from './types';

export const parseProcStat = (line: string) => {
  const parts = line.replace(/ +/g, ' ').split(' ');
  const user = parts.length >= 2 ? toInt(parts[1]) : 0;
  const nice = parts.length >= 3 ? toInt(parts[2]) : 0;
  const system = parts.length >= 4 ? toInt(parts[3]) : 0;
  const idle = parts.length >= 5 ? toInt(parts[4]) : 0;
  const iowait = parts.length >= 6 ? toInt(parts[5]) : 0;
  const irq = parts.length >= 7 ? toInt(parts[6]) : 0;
  const softirq = parts.length >= 8 ? toInt(parts[7]) : 0;
  const steal = parts.length >= 9 ? toInt(parts[8]) : 0;
  const guest = parts.length >= 10 ? toInt(parts[9]) : 0;
  const guest_nice = parts.length >= 11 ? toInt(parts[10]) : 0;
  return user + nice + system + idle + iowait + irq + softirq + steal + guest + guest_nice;
};

// drops NaN/Infinity/negative values and scales cpuu + cpus down proportionally
// if their sum exceeds 100 (normalized against all cores)
export const clampCpuPair = (cpuu: number, cpus: number) => {
  if (!Number.isFinite(cpuu) || cpuu < 0) {
    cpuu = 0;
  }
  if (!Number.isFinite(cpus) || cpus < 0) {
    cpus = 0;
  }
  const total = cpuu + cpus;
  if (total > 100) {
    cpuu = (cpuu / total) * 100;
    cpus = (cpus / total) * 100;
  }
  return { cpuu, cpus };
};

// processLoad() / services(): keep the baselines of pids an other call asked for (e.g. processLoad('nginx')
// and processLoad('postgres') alternating), drop entries not refreshed for a minute so the list stays bounded
const CPU_BASELINE_TTL = 60000;
export const mergeCpuBaseline = (list: { [pid: string]: any }, fresh: { [pid: string]: any }) => {
  const now = Date.now();
  const result: { [pid: string]: any } = {};
  for (const pid of Object.keys(list)) {
    if (now - (list[pid].ms || 0) < CPU_BASELINE_TTL) {
      result[pid] = list[pid];
    }
  }
  for (const pid of Object.keys(fresh)) {
    result[pid] = { ...fresh[pid], ms: now };
  }
  return result;
};

export const calcProcStatLinux = (line: string, all: number, _cpu_old: ProcessCpuStatData): ProcStatData => {
  // comm may contain ')' and is written unescaped: it ends at the LAST ')' (as in procps)
  const open = line.indexOf('(');
  const close = line.lastIndexOf(')');
  if (open > 0 && close > open) {
    const parts = line
      .substring(close + 1)
      .replace(/ +/g, ' ')
      .split(' ');
    if (parts.length >= 16) {
      const pid = toInt(line.substring(0, open));
      const utime = toInt(parts[12]);
      const stime = toInt(parts[13]);
      // parts[i] is stat field i + 2: num_threads (20), processor (39)
      const threads = parts.length > 18 ? toInt(parts[18]) : null;
      const cpuCore = parts.length > 37 ? toInt(parts[37]) : null;
      // calc - child times (cutime/cstime) are deliberately left out: reaping a child adds its
      // whole lifetime in one interval, which is what produced the >100% spikes in #1007.
      // top, htop and Task Manager exclude them too.
      let cpuu = 0;
      let cpus = 0;
      // a pid baseline can be older than the last call (see mergeCpuBaseline) - it carries its own 'all'
      const baseAll = _cpu_old.list[pid]?.all ?? _cpu_old.all;
      if (baseAll > 0 && _cpu_old.list[pid]) {
        const delta = all - baseAll;
        cpuu = delta > 0 ? ((utime - _cpu_old.list[pid].utime) / delta) * 100 : 0; // user
        cpus = delta > 0 ? ((stime - _cpu_old.list[pid].stime) / delta) * 100 : 0; // system
      } else {
        cpuu = all > 0 ? (utime / all) * 100 : 0; // user
        cpus = all > 0 ? (stime / all) * 100 : 0; // system
      }
      // normalized against all cores, so 100 is the ceiling for cpuu + cpus
      const clamped = clampCpuPair(cpuu, cpus);
      return {
        pid: pid,
        name: '',
        utime: utime,
        stime: stime,
        cpuu: clamped.cpuu,
        cpus: clamped.cpus,
        threads,
        cpuCore
      };
    }
  }
  return {
    pid: 0,
    name: '',
    utime: 0,
    stime: 0,
    cpuu: 0,
    cpus: 0
  };
};

// name: value (FreeBSD, macOS), name=value (OpenBSD), name = value (NetBSD)
export const sysctlLines = (stdout: string): string[] => stdout.split('\n').map((line) => line.replace(/^([\w.]+)\s*=\s*/, '$1: '));

export const cleanDefaults = (str: string): string => {
  const cmpStr = str.toLowerCase();
  if (cmpStr.indexOf('o.e.m.') === -1 && cmpStr.indexOf('default string') === -1 && cmpStr !== 'default' && cmpStr !== 'not specified') {
    return str || '';
  }
  return '';
};

// size with unit as printed by dmidecode in bytes: "32 GB", since version 3.7 "32 GiB"
export const parseDmiSize = (value: string): number => {
  const match = value.match(/^(\d+)\s*([kmgtp]?)(i?b|bytes)$/i);
  return match ? parseInt(match[1], 10) * 1024 ** ' kmgtp'.indexOf(match[2].toLowerCase()) : 0;
};

// cache size as printed by lscpu in bytes: "32K", "1.5 MiB (3 instances)", "unknown size"
export const parseCacheSize = (value: string): number | null => {
  const match = value.match(/([\d.]+)\s*([KMG]?)/i);
  return match ? Math.round(parseFloat(match[1]) * 1024 ** ' KMG'.indexOf(match[2].toUpperCase() || ' ')) : null;
};

// lscpu prints one block per core type (ARM big.LITTLE)
export const lscpuPhysicalCores = (lines: string[]): number => {
  const values = (name: string) => lines.filter((line) => line.trim().toLowerCase().startsWith(name)).map((line) => toInt(line.split(':')[1]));
  const sockets = values('socket(s)');
  return values('core(s) per socket').reduce((sum, cores, i) => sum + cores * (sockets[i] || 1), 0);
};

export const splitByNumber = (str: string) => {
  let numberStarted = false;
  let num = '';
  let cpart = '';
  for (const c of str) {
    if ((c >= '0' && c <= '9') || numberStarted) {
      numberStarted = true;
      num += c;
    } else {
      cpart += c;
    }
  }
  return [cpart, num];
};
