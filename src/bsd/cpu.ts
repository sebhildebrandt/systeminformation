import { cpus } from 'node:os';
import { cloneObj, getValue, nextTick } from '../common';
import { setCpuSpeed } from './../common/cpu';
import { initCpuResult } from '../common/defaults';
import { execSave } from '../common/exec';
import { cpuBrandManufacturer, cpuManufacturer, getAMDSpeed } from '../common/mappings';
import { getCpuCurrentSpeed } from '../cpu-current-speed';
import { cpuCache } from './cpu-cache';
import { cpuFlags } from './cpu-flags';

export const cpu = async () => {
  await nextTick();
  const result = cloneObj(initCpuResult);
  const flags = await cpuFlags();
  result.flags = flags;
  result.virtualization = flags.indexOf('vmx') > -1 || flags.indexOf('svm') > -1;

  let modelline = '';
  if (cpus()[0]?.model) {
    modelline = cpus()[0].model;
  }
  const { stdout } = await execSave('dmidecode -t 4');
  if (stdout) {
    const data = stdout.toString().split('# dmidecode');
    const processor = data.length > 1 ? data[1] : '';

    const lines = processor.split('\n');
    result.brand = modelline.split('@')[0].trim();
    result.speed = modelline.split('@')[1] ? parseFloat(modelline.split('@')[1].trim()) : 0;
    if (result.speed === 0 && (result.brand.indexOf('AMD') > -1 || result.brand.toLowerCase().indexOf('ryzen') > -1)) {
      result.speed = getAMDSpeed(result.brand);
    }
    if (result.speed === 0) {
      const current = await getCpuCurrentSpeed();
      if (current.avg !== 0) {
        result.speed = current.avg;
      }
    }
    setCpuSpeed(result.speed);
    result.speedMin = result.speed;
    result.speedMax = Math.round(parseFloat(getValue(lines, 'max speed').replace(/Mhz/g, '')) / 10.0) / 100 || result.speed;

    const brandManufacturer = cpuBrandManufacturer(result.brand);
    result.brand = brandManufacturer.brand;
    result.manufacturer = brandManufacturer.manufacturer;
    result.vendor = cpuManufacturer(getValue(lines, 'manufacturer'));
    const sig = getValue(lines, 'signature');
    const sigParts = sig.split(',');
    for (let i = 0; i < sigParts.length; i++) {
      sigParts[i] = sigParts[i].trim();
    }
    result.family = getValue(sigParts, 'Family', ' ', true);
    result.model = getValue(sigParts, 'Model', ' ', true);
    result.stepping = getValue(sigParts, 'Stepping', ' ', true);
    result.revision = '';
    const voltage = parseFloat(getValue(lines, 'voltage'));
    result.voltage = Number.isNaN(voltage) ? '' : voltage.toFixed(2);
    // dmidecode -t 4 has no cache blocks
    result.cache = await cpuCache();
    // socket type
    result.socket = getValue(lines, 'Upgrade').replace('Socket', '').trim();
    // # threads / # cores
    const threadCount = getValue(lines, 'thread count').trim();
    const coreCount = getValue(lines, 'core count').trim();
    if (coreCount && threadCount) {
      result.cores = parseInt(threadCount, 10);
      result.physicalCores = parseInt(coreCount, 10);
    }
  } else {
    const brandManufacurer = cpuBrandManufacturer(cpus()[0].model);
    return {
      ...result,
      speed: Number((cpus()[0].speed / 1000).toFixed(2)),
      brand: brandManufacurer.brand,
      manufacturer: brandManufacurer.manufacturer
    };
  }
  return result;
};
