import { getValue, nextTick } from '../common';
import { LINUX } from '../common/const';
import { execSave } from '../common/exec';
import { readFileMax } from '../common/files';
import type { PrinterData } from '../common/types';

const parseLinuxCupsHeader = (lines: string[]) => {
  const result: any = {};
  if (lines?.length && lines[0]) {
    if (lines[0].indexOf(' CUPS v') > 0) {
      const parts = lines[0].split(' CUPS v');
      result.cupsVersion = parts[1];
    }
  }
  return result;
};

const parseLinuxCupsPrinter = (lines: string[], isDefault: boolean): PrinterData => {
  const printerId = getValue(lines, 'PrinterId', ' ');
  return {
    id: printerId ? parseInt(printerId, 10) : null,
    name: getValue(lines, 'Info', ' '),
    model: lines.length > 0 && lines[0] ? lines[0].split(' ')[0].replace(/>$/, '') : '',
    uri: getValue(lines, 'DeviceURI', ' '),
    uuid: getValue(lines, 'UUID', ' '),
    status: getValue(lines, 'State', ' '),
    local: getValue(lines, 'Location', ' ').toLowerCase().startsWith('local'),
    default: isDefault,
    shared: getValue(lines, 'Shared', ' ').toLowerCase().startsWith('yes'),
    engine: null,
    engineVersion: null
  };
};

const parseLinuxLpstatPrinter = (lines: string[], id: number): PrinterData => {
  return {
    id: id,
    name: getValue(lines, 'Description', ':', true),
    model: lines.length > 0 && lines[0] ? lines[0].split(' ')[0] : '',
    uri: null,
    uuid: null,
    status: lines.length > 0 && lines[0] ? (lines[0].indexOf(' idle') > 0 ? 'idle' : lines[0].indexOf(' printing') > 0 ? 'printing' : 'unknown') : null,
    local: getValue(lines, 'Location', ':', true).toLowerCase().startsWith('local'),
    default: null,
    shared: getValue(lines, 'Shared', ' ').toLowerCase().startsWith('yes'),
    engine: null,
    engineVersion: null
  };
};

export const printer = async () => {
  await nextTick();
  const result: PrinterData[] = [];
  // printers.conf: header, then marker of the default printer and body per printer
  const parts = (await readFileMax('/etc/cups/printers.conf')).split(/<(Default)?Printer /);
  const printerHeader = parseLinuxCupsHeader(parts[0].split('\n'));
  for (let i = 1; i < parts.length; i += 2) {
    const printers = parseLinuxCupsPrinter(parts[i + 1].split('\n'), Boolean(parts[i]));
    if (printers.name) {
      printers.engine = 'CUPS';
      printers.engineVersion = printerHeader.cupsVersion;
      result.push(printers);
    }
  }
  if (result.length === 0) {
    if (LINUX) {
      // lpstat
      const { stdout } = await execSave('export LC_ALL=C.UTF-8; lpstat -lp 2>/dev/null; unset LC_ALL');
      const parts = `\n${stdout.toString()}`.split('\nprinter ');
      for (let i = 1; i < parts.length; i++) {
        const printers = parseLinuxLpstatPrinter(parts[i].split('\n'), i);
        result.push(printers);
      }
      return result;
    } else {
      return result;
    }
  } else {
    return result;
  }
};
