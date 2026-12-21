import { readdir, stat } from 'node:fs/promises';
import { execOptsWin, LINUX, WINDIR, WINDOWS } from './const';
import { execSecure, shareInflight } from './exec';
import { isSafePathSegment } from './security';
import type { GpuData, GpuNvidiaData } from './types';

let _nvidiaSmiPath: string | null = null;

export const getNvidiaSmi = async () => {
  if (_nvidiaSmiPath !== null) {
    return _nvidiaSmiPath;
  }

  if (WINDOWS) {
    // driver setup hard-links the current driver's nvidia-smi.exe into System32
    const system32Path = String.raw`${WINDIR}\System32\nvidia-smi.exe`;
    try {
      await stat(system32Path);
      _nvidiaSmiPath = system32Path;
      return _nvidiaSmiPath;
    } catch {}
    // fallback (older DCH drivers without the System32 link): newest
    // nvidia-smi.exe in the driver store - only nv* dirs can contain it
    try {
      const basePath = String.raw`${WINDIR}\System32\DriverStore\FileRepository`;
      let lastMod = 0;
      for (const dir of await readdir(basePath)) {
        if (!dir.toLowerCase().startsWith('nv') || !isSafePathSegment(dir)) {
          continue;
        }
        const smiPath = [basePath, dir, 'nvidia-smi.exe'].join('\\');
        try {
          const stats = await stat(smiPath);
          if (stats.ctimeMs > lastMod) {
            lastMod = stats.ctimeMs;
            _nvidiaSmiPath = smiPath;
          }
        } catch {}
      }
    } catch {}
  } else if (LINUX) {
    _nvidiaSmiPath = 'nvidia-smi';
  }
  // cache the negative result too - no driver store rescan on every call
  _nvidiaSmiPath = _nvidiaSmiPath || '';
  return _nvidiaSmiPath;
};

// a wedged driver can block nvidia-smi for minutes: execSecure settles on the timeout even then.
// gpu() and graphics() running in parallel share one call
export const nvidiaSmi = () =>
  shareInflight('nvidia-smi', async () => {
    const nvidiaSmiExe = await getNvidiaSmi();
    if (nvidiaSmiExe) {
      const nvidiaSmiOpts =
        '--query-gpu=driver_version,pci.sub_device_id,name,pci.bus_id,fan.speed,memory.total,memory.used,memory.free,utilization.gpu,utilization.memory,temperature.gpu,temperature.memory,power.draw,power.limit,clocks.gr,clocks.mem --format=csv,noheader,nounits';
      return execSecure(nvidiaSmiExe, nvidiaSmiOpts.split(' '), { ...execOptsWin, timeout: 10000 });
    }
    return '';
  });

const safeParseNumber = (value: any) => {
  if ([null, undefined].includes(value)) {
    return value;
  }
  return Number.parseFloat(value);
};

export const nvidiaDevices = async () => {
  const stdout = await nvidiaSmi();
  if (!stdout) {
    return [];
  }

  const gpus = stdout.split('\n').filter(Boolean);
  let results = gpus.map((gpu: string) => {
    const splittedData = gpu.split(', ').map((value) => (value.includes('N/A') ? undefined : value));
    if (splittedData.length === 16) {
      return {
        driverVersion: splittedData[0],
        subDeviceId: splittedData[1],
        name: splittedData[2],
        pciBus: splittedData[3],
        fanSpeed: safeParseNumber(splittedData[4]),
        memoryTotal: safeParseNumber(splittedData[5]),
        memoryUsed: safeParseNumber(splittedData[6]),
        memoryFree: safeParseNumber(splittedData[7]),
        utilizationGpu: safeParseNumber(splittedData[8]),
        utilizationMemory: safeParseNumber(splittedData[9]),
        temperatureGpu: safeParseNumber(splittedData[10]),
        temperatureMemory: safeParseNumber(splittedData[11]),
        powerDraw: safeParseNumber(splittedData[12]),
        powerLimit: safeParseNumber(splittedData[13]),
        clockCore: safeParseNumber(splittedData[14]),
        clockMemory: safeParseNumber(splittedData[15])
      };
    } else {
      return null;
    }
  });
  results = results.filter((item) => {
    return item !== null && 'pciBus' in item;
  });
  return results;
};

// 0 is a valid reading (idle GPU, zero-RPM fan)
const isNumber = (value: unknown): value is number => typeof value === 'number' && !Number.isNaN(value);

export const mergeControllerNvidia = (controller: GpuData, nvidia: GpuNvidiaData | any) => {
  if (nvidia.driverVersion) {
    controller.driverVersion = nvidia.driverVersion;
  }
  if (nvidia.subDeviceId) {
    controller.subDeviceId = nvidia.subDeviceId;
  }
  if (nvidia.name) {
    controller.name = nvidia.name;
  }
  if (nvidia.pciBus) {
    controller.pciBus = nvidia.pciBus;
  }
  if (isNumber(nvidia.fanSpeed)) {
    controller.fanSpeed = nvidia.fanSpeed;
  }
  if (nvidia.memoryTotal) {
    controller.memoryTotal = nvidia.memoryTotal;
    controller.vram = nvidia.memoryTotal;
    controller.vramDynamic = false;
  }
  if (isNumber(nvidia.memoryUsed)) {
    controller.memoryUsed = nvidia.memoryUsed;
  }
  if (isNumber(nvidia.memoryFree)) {
    controller.memoryFree = nvidia.memoryFree;
  }
  if (isNumber(nvidia.utilizationGpu)) {
    controller.utilizationGpu = nvidia.utilizationGpu;
  }
  if (isNumber(nvidia.utilizationMemory)) {
    controller.utilizationMemory = nvidia.utilizationMemory;
  }
  if (isNumber(nvidia.temperatureGpu)) {
    controller.temperatureGpu = nvidia.temperatureGpu;
  }
  if (isNumber(nvidia.temperatureMemory)) {
    controller.temperatureMemory = nvidia.temperatureMemory;
  }
  if (isNumber(nvidia.powerDraw)) {
    controller.powerDraw = nvidia.powerDraw;
  }
  if (nvidia.powerLimit) {
    controller.powerLimit = nvidia.powerLimit;
  }
  if (isNumber(nvidia.clockCore)) {
    controller.clockCore = nvidia.clockCore;
  }
  if (isNumber(nvidia.clockMemory)) {
    controller.clockMemory = nvidia.clockMemory;
  }
  return controller;
};
