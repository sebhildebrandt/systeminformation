import { cloneObj, getValue, nextTick } from '../common';
import { initSystem } from '../common/defaults';
import { cleanDefaults } from '../common/parse';
import { psStatic } from '../common/windows';

export const system = async () => {
  await nextTick();
  const result = cloneObj(initSystem);
  try {
    let stdout = (await psStatic('Get-CimInstance Win32_ComputerSystemProduct | select Name,Vendor,Version,IdentifyingNumber,UUID | fl')).toString();
    if (stdout) {
      let lines = stdout.split('\r\n');
      result.manufacturer = cleanDefaults(getValue(lines, 'vendor', ':'));
      result.model = cleanDefaults(getValue(lines, 'name', ':')) || result.model;
      result.version = cleanDefaults(getValue(lines, 'version', ':'));
      result.serial = cleanDefaults(getValue(lines, 'identifyingnumber', ':')) || result.serial;
      result.uuid = getValue(lines, 'uuid', ':').toLowerCase();
      // detect virtual (1)
      const model = result.model.toLowerCase();
      if (model === 'virtualbox' || model === 'kvm' || model === 'virtual machine' || model === 'bochs' || model.startsWith('vmware') || model.startsWith('qemu') || model.startsWith('parallels')) {
        result.virtual = true;
        if (model.startsWith('virtualbox')) {
          result.virtualHost = 'VirtualBox';
        }
        if (model.startsWith('vmware')) {
          result.virtualHost = 'VMware';
        }
        if (model.startsWith('kvm')) {
          result.virtualHost = 'KVM';
        }
        if (model.startsWith('bochs')) {
          result.virtualHost = 'bochs';
        }
        if (model.startsWith('qemu')) {
          result.virtualHost = 'KVM';
        }
        if (model.startsWith('parallels')) {
          result.virtualHost = 'Parallels';
        }
      }
      const manufacturer = result.manufacturer.toLowerCase();
      if (manufacturer.startsWith('vmware') || manufacturer.startsWith('qemu') || manufacturer === 'xen' || manufacturer.startsWith('parallels')) {
        result.virtual = true;
        if (manufacturer.startsWith('vmware')) {
          result.virtualHost = 'VMware';
        }
        if (manufacturer.startsWith('xen')) {
          result.virtualHost = 'Xen';
        }
        if (manufacturer.startsWith('qemu')) {
          result.virtualHost = 'KVM';
        }
        if (manufacturer.startsWith('parallels')) {
          result.virtualHost = 'Parallels';
        }
      }
      stdout = (await psStatic('Get-CimInstance MS_Systeminformation -Namespace "root/wmi" | select systemsku | fl')).toString();
      if (stdout) {
        lines = stdout.split('\r\n');
        result.sku = cleanDefaults(getValue(lines, 'systemsku', ':')) || result.sku;
      }
      if (!result.virtual) {
        stdout = (await psStatic('Get-CimInstance Win32_bios | select Version, SerialNumber, SMBIOSBIOSVersion')).toString();
        if (stdout) {
          if (
            stdout.indexOf('VRTUAL') >= 0 ||
            stdout.indexOf('A M I ') >= 0 ||
            stdout.indexOf('VirtualBox') >= 0 ||
            stdout.indexOf('VMWare') >= 0 ||
            stdout.indexOf('Xen') >= 0 ||
            stdout.indexOf('Parallels') >= 0
          ) {
            result.virtual = true;
            if (stdout.indexOf('VirtualBox') >= 0 && !result.virtualHost) {
              result.virtualHost = 'VirtualBox';
            }
            if (stdout.indexOf('VMware') >= 0 && !result.virtualHost) {
              result.virtualHost = 'VMware';
            }
            if (stdout.indexOf('Xen') >= 0 && !result.virtualHost) {
              result.virtualHost = 'Xen';
            }
            if (stdout.indexOf('VRTUAL') >= 0 && !result.virtualHost) {
              result.virtualHost = 'Hyper-V';
            }
            if (stdout.indexOf('A M I') >= 0 && !result.virtualHost) {
              result.virtualHost = 'Virtual PC';
            }
            if (stdout.indexOf('Parallels') >= 0 && !result.virtualHost) {
              result.virtualHost = 'Parallels';
            }
          }
        }
      }
    }
  } catch {}
  return result;
};
