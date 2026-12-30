import { cloneObj, getValue, nextTick } from '../common';
import { execOptsLinux } from '../common/const';
import { parseDateTime } from '../common/datetime';
import { initBios } from '../common/defaults';
import { execSave } from '../common/exec';
import { DMI_PATH, readSysfsMany } from '../common/files';
import { isRaspberry } from '../common/raspberry';
import type { BiosData } from './../common/types';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// fixed by the SMBIOS specification
const DMI_DATE = { dateFormat: 'mm/dd/yyyy' };

export const parseRpiFirmware = (stdout: string) => {
  const [firmware = '', bootloader = ''] = stdout.split('---');
  const hash = (text: string) => (text.match(/^version\s+([0-9a-f]+)/m)?.[1] || '').slice(0, 12);
  const date = firmware.match(/^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})/m);
  const month = date ? MONTHS.indexOf(date[1].toLowerCase()) + 1 : 0;
  return {
    vendor: 'Raspberry Pi',
    version: hash(firmware),
    releaseDate: date && month ? `${date[3]}-${`0${month}`.slice(-2)}-${`0${date[2]}`.slice(-2)}` : '',
    revision: hash(bootloader)
  };
};

export const bios = async () => {
  await nextTick();
  const result: BiosData = cloneObj(initBios);
  let lines = (await execSave('export LC_ALL=C; dmidecode -t bios 2>/dev/null; unset LC_ALL', execOptsLinux)).stdout.split('\n');
  result.vendor = getValue(lines, 'Vendor');
  result.version = getValue(lines, 'Version');
  let datetime = getValue(lines, 'Release Date');
  result.releaseDate = parseDateTime(datetime, DMI_DATE).date;
  // renamed in dmidecode 3.7
  result.revision = getValue(lines, 'BIOS Revision') || getValue(lines, 'Platform Firmware Revision');
  result.serial = getValue(lines, 'SerialNumber');
  const language = getValue(lines, 'Currently Installed Language').split('|')[0];
  if (language) {
    result.language = language;
  }
  if (lines.some((line: string) => line.indexOf('Characteristics:') >= 0)) {
    const features: string[] = [];
    lines.forEach((line: string) => {
      if (line.indexOf(' is supported') >= 0) {
        const feature = line.split(' is supported')[0].trim();
        features.push(feature);
      }
    });
    result.features = features;
  }
  // Non-Root values
  try {
    lines = await readSysfsMany(DMI_PATH, ['bios_date', 'bios_release', 'bios_vendor', 'bios_version']);
    result.vendor = !result.vendor ? getValue(lines, 'bios_vendor') : result.vendor;
    result.version = !result.version ? getValue(lines, 'bios_version') : result.version;
    result.revision = !result.revision ? getValue(lines, 'bios_release') : result.revision;
    datetime = getValue(lines, 'bios_date');
    result.releaseDate = !result.releaseDate ? parseDateTime(datetime, DMI_DATE).date : result.releaseDate;
  } catch {}
  if (!result.vendor && (await isRaspberry())) {
    const { stdout } = await execSave("vcgencmd version 2>/dev/null; echo '---'; vcgencmd bootloader_version 2>/dev/null", execOptsLinux);
    const rpi = parseRpiFirmware(stdout);
    if (rpi.version) {
      Object.assign(result, rpi);
    }
  }
  return result;
};
