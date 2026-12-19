import { cloneObj, nextTick } from '../common';
import { plistParser, spItems } from '../common/darwin';
import { initPlatformSecurity } from '../common/defaults';
import { exec, execSave } from '../common/exec';
import type { PlatformSecureBootLevel, PlatformSecurityData } from '../common/types';

const RESOURCES = '/System/Library/SystemProfiler/SPiBridgeReporter.spreporter/Contents/Resources';

const LEVELS: Record<string, PlatformSecureBootLevel> = {
  'Full Security': 'full',
  'Medium Security': 'medium',
  'Reduced Security': 'reduced',
  'Permissive Security': 'permissive',
  'No Security': 'none'
};

type LocTable = Record<string, Record<string, string>>;

export const parseLocStrings = (stdout: string): LocTable =>
  Object.fromEntries(
    stdout
      .split('\n')
      .filter((line) => line.trim())
      .map((line, i) => [String(i), JSON.parse(line)])
  );

const loadLocTable = async (): Promise<LocTable> => {
  try {
    return JSON.parse((await exec(`plutil -convert json -o - "${RESOURCES}/Localizable.loctable"`)).stdout.toString());
  } catch {
    // macOS 11 and older: one Localizable.strings per language instead of the loctable
    const { stdout } = await exec(`for f in "${RESOURCES}"/*.lproj/Localizable.strings; do plutil -convert json -o - "$f"; echo; done`);
    return parseLocStrings(stdout.toString());
  }
};

// system_profiler localizes values - the reporter's string tables (all languages) map them back to the English keys
let _locTable: Promise<LocTable> | null = null;
const locTable = () => {
  if (!_locTable) {
    _locTable = loadLocTable().catch(() => {
      _locTable = null;
      return {};
    });
  }
  return _locTable;
};

export const parseDarwinPlatformSecurity = (iBridge: any, hardware: any, table: LocTable): PlatformSecurityData => {
  const result: PlatformSecurityData = cloneObj(initPlatformSecurity);
  const appleSilicon = !!hardware?.chip_type;
  const tChip = /T([12])/.exec(iBridge?.ibridge_model_name || '');
  if (appleSilicon) {
    result.securityChip = { type: 'apple-silicon', vendor: 'Apple', model: hardware.chip_type, specVersion: '', firmwareVersion: iBridge?.ibridge_build || '' };
  } else if (tChip) {
    result.securityChip = {
      type: tChip[1] === '1' ? 'apple-t1' : 'apple-t2',
      vendor: 'Apple',
      model: `Apple T${tChip[1]} Security Chip`,
      specVersion: '',
      firmwareVersion: iBridge?.ibridge_build || ''
    };
  }

  const value = iBridge?.ibridge_secure_boot;
  if (value) {
    const langs = Object.values(table).filter((t) => t && typeof t === 'object');
    let keys = Object.keys(LEVELS).filter((key) => key === value || langs.some((t) => t[key] === value));
    if (keys.length > 1) {
      // some translations are ambiguous (e.g. Norwegian medium / permissive) - medium exists on T2 only
      keys = keys.filter((key) => (appleSilicon ? key !== 'Medium Security' : key !== 'Permissive Security' && key !== 'Reduced Security'));
    }
    const level = LEVELS[keys[0] ?? ''] ?? '';
    result.secureBoot.level = level;
    result.secureBoot.enabled = level ? level !== 'none' : null;
  } else if (hardware && !appleSilicon && result.securityChip.type !== 'apple-t2') {
    // Intel Macs without T2 have no secure boot
    result.secureBoot.enabled = false;
    result.secureBoot.level = 'none';
  }
  // DMA protection (IOMMU per device) is always on with T2 and Apple Silicon
  if (appleSilicon || result.securityChip.type === 'apple-t2') {
    result.dmaProtection = true;
  }
  return result;
};

// csrutil status / authenticated-root status
// "enabled (Custom Configuration)": single protections were turned off - not fully protected
export const parseCsrutil = (stdout: string): boolean | null => {
  const status = (stdout.split(':')[1] || '').trim().toLowerCase();
  if (!status) return null;
  return status.startsWith('enabled') && !status.includes('custom');
};

export const platformSecurity = async (): Promise<PlatformSecurityData> => {
  await nextTick();
  let result: PlatformSecurityData = cloneObj(initPlatformSecurity);
  try {
    const { stdout } = await exec('system_profiler SPiBridgeDataType SPHardwareDataType -xml');
    const data = plistParser(stdout.toString(), false);
    const iBridge = spItems(data, 'SPiBridgeDataType')[0];
    const hardware = spItems(data, 'SPHardwareDataType')[0];
    result = parseDarwinPlatformSecurity(iBridge, hardware, iBridge?.ibridge_secure_boot ? await locTable() : {});
  } catch {}
  // csrutil does not exist before OS X 10.11, authenticated-root (SSV) not before macOS 11
  const [sip, ssv] = await Promise.all([execSave('csrutil status'), execSave('csrutil authenticated-root status')]);
  result.os.sip = parseCsrutil(sip.stdout);
  result.os.ssv = parseCsrutil(ssv.stdout);
  return result;
};
