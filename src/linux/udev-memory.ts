import { execOptsLinux } from '../common/const';
import { execSave } from '../common/exec';

// SMBIOS memory data collected by systemd-udev, readable without root (unlike dmidecode)
export const udevMemory = async (): Promise<string[]> => {
  const { stdout } = await execSave('udevadm info -q property -p /sys/class/dmi/id 2>/dev/null', execOptsLinux);
  return stdout.split('\n').filter((line) => line.startsWith('MEMORY_'));
};

// one text block per memory device, with the labels of dmidecode
export const udevMemoryDevices = (lines: string[]): string[] => {
  const devices: string[] = [];
  lines.forEach((line) => {
    const match = line.match(/^MEMORY_DEVICE_(\d+)_([A-Z_]+)=(.*)$/);
    if (!match) {
      return;
    }
    const [, slot, key, value] = match;
    // systemd prints voltages with one significant digit: 1.1 V and 1.2 V are both "1"
    if (key.endsWith('_VOLTAGE') && /^\d+$/.test(value)) {
      return;
    }
    const label = key.replace('CONFIGURED_SPEED_MTS', 'CONFIGURED_MEMORY_SPEED').replace('SPEED_MTS', 'SPEED').replace(/_/g, ' ');
    const index = parseInt(slot, 10);
    devices[index] = `${devices[index] || ''}${label}: ${value}${key === 'SIZE' ? ' bytes' : ''}\n`;
  });
  return devices.filter(Boolean);
};
