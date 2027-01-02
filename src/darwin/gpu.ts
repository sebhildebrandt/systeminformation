import { arch } from 'node:os';
import { cloneObj, nextTick } from '../common';
import { plistParser } from '../common/darwin';
import { exec, shareInflight } from '../common/exec';
import { graphicsMetalVersion, graphicsModelToVendor, graphicsVendorToId } from '../common/mappings';
import type { GpuData } from '../common/types';

const parseControllersDarwin = (graphicsArr: any[]): GpuData[] => {
  const controllers: GpuData[] = [];
  try {
    graphicsArr.forEach((item: any) => {
      const bus = (item.sppci_bus || '').indexOf('builtin') > -1 ? 'Built-In' : (item.sppci_bus || '').indexOf('pcie') > -1 ? 'PCIe' : '';
      const vram = (parseInt(item.spdisplays_vram || '', 10) || 0) * ((item.spdisplays_vram || '').indexOf('GB') > -1 ? 1024 : 1);
      const vramDyn = (parseInt(item.spdisplays_vram_shared || '', 10) || 0) * ((item.spdisplays_vram_shared || '').indexOf('GB') > -1 ? 1024 : 1);
      const metalVersion = graphicsMetalVersion(item.spdisplays_mtlgpufamilysupport || item.spdisplays_metal || item.spdisplays_metalfamily || '');
      controllers.push({
        vendor: graphicsModelToVendor(item.spdisplays_vendor || '') || item.spdisplays_vendor || '',
        model: item.sppci_model || '',
        bus,
        vramDynamic: bus === 'Built-In',
        vram: vram || vramDyn || null,
        deviceId: item['spdisplays_device-id'] || '',
        vendorId: item['spdisplays_vendor-id'] || graphicsVendorToId((item['spdisplays_vendor'] || '') + (item.sppci_model || '')),
        external: item.sppci_device_type === 'spdisplays_egpu',
        cores: item['sppci_cores'] || null,
        metalVersion
      });
    });
  } catch {}
  return controllers;
};

// Apple Silicon: built-in GPU only, the data never changes
let _controllers: GpuData[] = [];

export const gpu = async () => {
  await nextTick();
  let result: GpuData[] = [];

  try {
    if (_controllers.length) {
      result = cloneObj(_controllers);
    } else {
      const { stdout } = await shareInflight('SPDisplaysDataType', () => exec('system_profiler -xml -detailLevel full SPDisplaysDataType'));
      result = parseControllersDarwin(plistParser(stdout));
      if (arch() === 'arm64') {
        _controllers = cloneObj(result);
      }
    }
    try {
      // GPU temperature (Apple Silicon) - optional macos-smc dependency
      const smc = require('macos-smc');
      const gpuMax = smc.temperatures()?.gpu?.max;
      if (typeof gpuMax === 'number') {
        for (const controller of result) {
          if (controller.bus === 'Built-In') {
            controller.temperatureGpu = Math.round(gpuMax * 100) / 100;
          }
        }
      }
    } catch {}
  } catch {}
  return result;
};
