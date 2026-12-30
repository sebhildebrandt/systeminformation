import { totalmem } from 'node:os';
import { getValue, nextTick, toInt } from '../common';
import { execOptsLinux } from '../common/const';
import { exec } from '../common/exec';
import { readFileLines } from '../common/files';
import { getMemManufacturer, memType, raspberryClockSpeed } from '../common/mappings';
import { cleanDefaults, parseDmiSize } from '../common/parse';
import { isRaspberry } from '../common/raspberry';
import type { MemLayoutData } from '../common/types';
import { udevMemory, udevMemoryDevices } from './udev-memory';

export const memLayout = async () => {
  await nextTick();
  const result: MemLayoutData[] = [];
  try {
    let { stdout } = await exec(
      'export LC_ALL=C; dmidecode -t memory 2>/dev/null | grep -iE "Size:|Width:|Type|Speed|Manufacturer|Form Factor|Locator|Memory Device|Serial Number|Voltage|Part Number"; unset LC_ALL',
      execOptsLinux
    );
    let devices = stdout.toString().split('Memory Device').splice(1);
    if (!devices.length) {
      devices = udevMemoryDevices(await udevMemory());
    }
    devices.forEach((device) => {
      const lines = device.split('\n');
      const size = parseDmiSize(getValue(lines, 'Size'));
      let bank = getValue(lines, 'Bank Locator');
      if (bank.toLowerCase().indexOf('bad') >= 0) {
        bank = '';
      }
      const formFactor = getValue(lines, 'Form Factor:').replace(/^unknown$/i, '');

      if (size > 0) {
        const totalWidth = toInt(getValue(lines, 'Total Width'));
        const dataWidth = toInt(getValue(lines, 'Data Width'));
        result.push({
          size,
          bank,
          channel: null,
          type: memType(getValue(lines, 'Type:')),
          ecc: dataWidth && totalWidth ? totalWidth > dataWidth : false,
          // dmidecode >= 3.1 renamed "Configured Clock Speed" to "Configured Memory Speed" - without
          // the new label this silently fell back to Speed, the rated instead of the running speed
          clockSpeed: toInt(getValue(lines, 'Configured Memory Speed:')) || toInt(getValue(lines, 'Configured Clock Speed:')) || toInt(getValue(lines, 'Speed:')) || null,
          formFactor,
          manufacturer: getMemManufacturer(cleanDefaults(getValue(lines, 'Manufacturer:'))),
          partNum: cleanDefaults(getValue(lines, 'Part Number:')),
          serialNum: cleanDefaults(getValue(lines, 'Serial Number:')),
          voltageConfigured: parseFloat(getValue(lines, 'Configured Voltage:')) || null,
          voltageMin: parseFloat(getValue(lines, 'Minimum Voltage:')) || null,
          voltageMax: parseFloat(getValue(lines, 'Maximum Voltage:')) || null
        });
      } else {
        result.push({
          size: 0,
          bank,
          channel: null,
          type: 'Empty',
          ecc: null,
          clockSpeed: 0,
          formFactor,
          manufacturer: '',
          partNum: '',
          serialNum: '',
          voltageConfigured: null,
          voltageMin: null,
          voltageMax: null
        });
      }
    });
    if (!result.length) {
      result.push({
        size: totalmem(),
        bank: '',
        channel: null,
        type: null,
        ecc: null,
        clockSpeed: 0,
        formFactor: '',
        manufacturer: '',
        partNum: '',
        serialNum: '',
        voltageConfigured: null,
        voltageMin: null,
        voltageMax: null
      });

      // Try Raspberry PI
      let lines = await readFileLines('/proc/cpuinfo');
      const version = getValue(lines, 'revision', ':', true).toLowerCase();

      if (await isRaspberry(lines)) {
        result[0].type = 'LPDDR2';
        result[0].type = version?.[2] && version[2] === '3' ? 'LPDDR4' : result[0].type;
        result[0].type = version?.[2] && version[2] === '4' ? 'LPDDR4X' : result[0].type;
        result[0].ecc = false;
        result[0].clockSpeed = (version?.[2] && raspberryClockSpeed[version[2]]) || 400;
        result[0].clockSpeed = version?.[4] && version[4] === 'd' ? 500 : result[0].clockSpeed;
        result[0].formFactor = 'SoC';

        ({ stdout } = await exec('vcgencmd get_config sdram_freq 2>/dev/null', execOptsLinux));
        lines = stdout.split('\n');
        const freq = parseInt(getValue(lines, 'sdram_freq', '=', true), 10) || 0;
        if (freq) {
          result[0].clockSpeed = freq;
        }

        ({ stdout } = await exec('vcgencmd measure_volts sdram_p 2>/dev/null', execOptsLinux));
        lines = stdout.split('\n');
        const voltage = parseFloat(getValue(lines, 'volt', '=', true)) || 0;
        if (voltage) {
          result[0].voltageConfigured = voltage;
          result[0].voltageMin = voltage;
          result[0].voltageMax = voltage;
        }
      }
    }
  } catch {}
  return result;
};
