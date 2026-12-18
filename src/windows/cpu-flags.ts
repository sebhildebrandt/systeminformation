import { nextTick } from '../common';
import { execOptsWin } from '../common/const';
import { exec } from '../common/exec';
import { psStatic } from '../common/windows';

// registry FeatureSet only - fast, used by cpu()
export const registryCpuFlags = async () => {
  await nextTick();
  let result = '';
  try {
    const { stdout } = await exec('reg query "HKEY_LOCAL_MACHINE\\HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0" /v FeatureSet', execOptsWin);
    const flag_hex = (stdout.split('0x').pop() || '').trim();
    const flag_bin_unpadded = parseInt(flag_hex, 16).toString(2);
    const flag_bin = '0'.repeat(32 - flag_bin_unpadded.length) + flag_bin_unpadded;
    // empty flags are the reserved fields in the CPUID feature bit list
    // as found on wikipedia:
    // https://en.wikipedia.org/wiki/CPUID
    const all_flags = [
      'fpu',
      'vme',
      'de',
      'pse',
      'tsc',
      'msr',
      'pae',
      'mce',
      'cx8',
      'apic',
      '',
      'sep',
      'mtrr',
      'pge',
      'mca',
      'cmov',
      'pat',
      'pse-36',
      'psn',
      'clfsh',
      '',
      'ds',
      'acpi',
      'mmx',
      'fxsr',
      'sse',
      'sse2',
      'ss',
      'htt',
      'tm',
      'ia64',
      'pbe'
    ];
    for (let f = 0; f < all_flags.length; f++) {
      if (flag_bin[f] === '1' && all_flags[f] !== '') {
        result += ` ${all_flags[f]}`;
      }
    }
    result = result.trim().toLowerCase();
    return result;
  } catch {
    return result;
  }
};

// IsProcessorFeaturePresent ids (winnt.h) -> linux flag names
const PF_FLAGS: Record<number, string> = {
  6: 'sse',
  10: 'sse2',
  12: 'nx',
  13: 'sse3',
  19: 'asimd',
  28: 'rdrand',
  31: 'crc32',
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
  const flags = (await registryCpuFlags()).split(' ').filter(Boolean);
  try {
    // Add-Type compiles once per PowerShell process; blocked in ConstrainedLanguage -> registry flags only
    const stdout = await psStatic(
      `if (-not ('SiCpuFeatures' -as [type])) { Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class SiCpuFeatures { [DllImport("kernel32.dll")] public static extern bool IsProcessorFeaturePresent(uint feature); }' }; @(${Object.keys(PF_FLAGS).join(',')}) | Where-Object { [SiCpuFeatures]::IsProcessorFeaturePresent($_) }`
    );
    flags.push(...parsePfFlags(String(stdout || '')));
  } catch {}
  return [...new Set(flags)].join(' ');
};
