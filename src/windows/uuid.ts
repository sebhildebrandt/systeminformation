import { cloneObj, getValue, nextTick } from '../common';
import { execOptsWin } from '../common/const';
import { initUUID } from '../common/defaults';
import { execFile } from '../common/exec';
import type { UuidData } from '../common/types';
import { psStatic, REG_EXE } from '../common/windows';

export const uuid = async () => {
  await nextTick();
  const result: UuidData = cloneObj(initUUID);
  try {
    // same query as system(): shares its cached result
    const psOut = await psStatic('Get-CimInstance Win32_ComputerSystemProduct | select Name,Vendor,Version,IdentifyingNumber,UUID | fl');
    const lines = psOut.toString().split('\r\n');
    result.hardware = getValue(lines, 'uuid', ':').toLowerCase();
    const { stdout } = await execFile(REG_EXE, ['query', 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], execOptsWin);
    const parts = stdout.toString().split('\n\r')[0].split('REG_SZ');
    result.os = parts.length > 1 ? parts[1].replace(/\r+|\n+|\s+/gi, '').toLowerCase() : '';
    return result;
  } catch {}
  return result;
};
