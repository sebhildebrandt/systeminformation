import { cloneObj, nextTick } from '../common';
import { initCpuTemperature } from '../common/defaults';
import { execSave } from '../common/exec';

export const cpuTemperature = async () => {
  await nextTick();
  const result = cloneObj(initCpuTemperature);
  const { stdout } = await execSave("/sbin/sysctl -i dev.cpu | grep '\\.temperature:'");
  const lines = stdout.toString().split('\n');
  let sum = 0;
  lines.forEach((line) => {
    const parts = line.split(':');
    // only dev.cpu.N.temperature - coretemp also has tjmax, delta, resolution, throttle_log
    if (parts.length > 1 && /^dev\.cpu\.\d+\.temperature$/.test(parts[0].trim())) {
      const temp = parseFloat(parts[1].replace(',', '.'));
      if (!result.max || temp > result.max) {
        result.max = temp;
      }
      sum = sum + temp;
      result.cores.push(temp);
    }
  });
  if (result.cores.length) {
    result.main = Math.round((sum / result.cores.length) * 100) / 100;
  }
  return result;
};
