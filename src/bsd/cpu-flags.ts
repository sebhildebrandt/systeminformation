import { readFile } from 'node:fs/promises';
import { nextTick } from '../common';
import { exec } from '../common/exec';

// FreeBSD / NetBSD: "Features2=0x...<SSE3,...,AVX>", OpenBSD: "cpu0: FPU,VME,...,AVX2,..."
export const parseDmesgCpuFlags = (dmesg: string) => {
  const flags: string[] = [];
  for (const line of dmesg.split('\n')) {
    const list = line.match(/features\d*=?\s*0x[0-9a-f]+\s*<([^>]*)>/i)?.[1] ?? line.match(/^cpu0: ([\w.\-]+(?:,[\w.\-]+){5,})\s*$/)?.[1];
    if (list) flags.push(...list.toLowerCase().split(','));
  }
  return [...new Set(flags.map((flag) => flag.replace(/^sse4\.([12])$/, 'sse4_$1')).filter(Boolean))].join(' ');
};

export const cpuFlags = async () => {
  await nextTick();
  try {
    // readable without root, unlike dmidecode
    const result = parseDmesgCpuFlags((await readFile('/var/run/dmesg.boot')).toString());
    if (result) return result;
  } catch {}
  let result = '';
  try {
    const { stdout } = await exec('dmidecode -t 4');
    const flagsArray: string[] = [];
    const parts = stdout.toString().split('\tFlags:');
    const parts2: string[] = parts.length > 1 ? parts[1].split('\tVersion:') : [''];
    const lines = parts2[0].split('\n');
    lines.forEach((line) => {
      const flag = (line.indexOf('(') ? line.split('(')[0].toLowerCase() : '').trim().replace(/\t/g, '');
      if (flag) {
        flagsArray.push(flag);
      }
    });
    result = flagsArray.join(' ').trim().toLowerCase();
    return result;
  } catch (e) {
    return result;
  }
};
