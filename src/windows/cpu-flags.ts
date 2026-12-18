import { nextTick } from '../common';
import { psStatic } from '../common/windows';

// IsProcessorFeaturePresent ids (winnt.h) -> linux flag names
const PF_FLAGS: Record<number, string> = {
  2: 'cx8',
  3: 'mmx',
  6: 'sse',
  7: '3dnow',
  8: 'tsc',
  9: 'pae',
  10: 'sse2',
  12: 'nx',
  13: 'sse3',
  14: 'cx16',
  17: 'xsave',
  19: 'asimd',
  22: 'fsgsbase',
  28: 'rdrand',
  31: 'crc32',
  32: 'rdtscp',
  34: 'atomics',
  36: 'ssse3',
  37: 'sse4_1',
  38: 'sse4_2',
  39: 'avx',
  40: 'avx2',
  41: 'avx512f'
};

export const parsePfFlags = (stdout: string) =>
  stdout
    .split(/\r?\n/)
    .map((line) => PF_FLAGS[Number.parseInt(line, 10)])
    .filter(Boolean);

export const cpuFlags = async () => {
  await nextTick();
  try {
    // Add-Type compiles once per PowerShell process; blocked in ConstrainedLanguage -> ''
    const stdout = await psStatic(
      `if (-not ('SiCpuFeatures' -as [type])) { Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class SiCpuFeatures { [DllImport("kernel32.dll")] public static extern bool IsProcessorFeaturePresent(uint feature); }' }; @(${Object.keys(PF_FLAGS).join(',')}) | Where-Object { [SiCpuFeatures]::IsProcessorFeaturePresent($_) }`
    );
    return parsePfFlags(String(stdout || '')).join(' ');
  } catch {
    return '';
  }
};
