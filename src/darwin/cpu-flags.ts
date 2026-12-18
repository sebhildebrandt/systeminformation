import { getValue, nextTick } from '../common';
import { exec } from '../common/exec';

// linux names, so the same check (e.g. 'avx') works on every platform
const X86_NAMES: Record<string, string> = {
  'avx1.0': 'avx',
  'sse4.1': 'sse4_1',
  'sse4.2': 'sse4_2'
};

const ARM_NAMES: Record<string, string> = {
  advsimd: 'asimd',
  advsimd_hpfpcvt: 'asimdhp',
  fp16: 'fphp',
  lse: 'atomics',
  lse2: 'uscat',
  dotprod: 'asimddp',
  fhm: 'asimdfhm',
  rdm: 'asimdrdm',
  sha256: 'sha2',
  dpb: 'dcpop',
  dpb2: 'dcpodp',
  lrcpc2: 'ilrcpc',
  frintts: 'frint',
  pauth: 'paca'
};

export const parseDarwinCpuFlags = (stdout: string) => {
  const lines = stdout.split('\n');
  const x86 = `${getValue(lines, 'machdep.cpu.features')} ${getValue(lines, 'machdep.cpu.leaf7_features')}`.toLowerCase().split(/\s+/).filter(Boolean);
  if (x86.length) {
    return [...new Set(x86.map((flag) => X86_NAMES[flag] || flag))].join(' ');
  }
  // Apple Silicon: hw.optional.arm.FEAT_xxx: 1
  const arm = lines
    .map((line) => line.match(/^hw\.optional\.arm\.(FEAT_\w+|AdvSIMD\w*):\s*1\s*$/))
    .filter((match) => match !== null)
    .map((match) => {
      const flag = match[1].replace(/^FEAT_/, '').toLowerCase();
      return ARM_NAMES[flag] || flag;
    });
  if (arm.length && /^hw\.optional\.floatingpoint:\s*1/m.test(stdout)) arm.unshift('fp');
  return [...new Set(arm)].join(' ');
};

export const cpuFlags = async () => {
  await nextTick();
  let stdout = '';
  try {
    ({ stdout } = await exec('sysctl -i machdep.cpu.features machdep.cpu.leaf7_features hw.optional'));
  } catch {}
  return parseDarwinCpuFlags(stdout);
};
