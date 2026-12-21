import { nextTick } from '../common';
import { execOptsLinux } from '../common/const';
import { exec, execSave } from '../common/exec';
import { readSysfs } from '../common/files';
import { blkStdoutToObject, parseLinuxBlk } from '../common/filesys';
import { diskVendorFromModel } from '../common/mappings';
import { isSafePathSegment, sanitizeShellString } from '../common/security';
import type { DiskLayoutData } from '../common/types';

const virtualBlockDevice = /^(ram|zram|loop|dm-|nbd|fd)\d*$/;

export const diskLayout = async (): Promise<DiskLayoutData[]> => {
  await nextTick();
  const result: DiskLayoutData[] = [];
  let stdout = '';
  let cmd = '';
  let cmdFullSmart = '';
  try {
    ({ stdout } = await exec('export LC_ALL=C.UTF-8; lsblk -ablJO 2>/dev/null; unset LC_ALL', execOptsLinux));
    const out = stdout.trim();
    let devices = [];
    try {
      const outJSON = JSON.parse(out);
      if (outJSON && Object.keys(outJSON).includes('blockdevices')) {
        devices = outJSON.blockdevices.filter((item: any) => {
          return (
            item.type === 'disk' &&
            item.size > 0 &&
            (item.model !== null ||
              (item.mountpoint === null &&
                item.label === null &&
                item.fstype === null &&
                item.parttype === null &&
                item.path &&
                // pseudo devices are filtered by name - virtual disks report no model and 'disc-max' 0 (#919)
                !virtualBlockDevice.test(item.name || item.path.replace('/dev/', ''))))
          );
        });
      }
    } catch {
      // fallback to older version of lsblk
      try {
        ({ stdout } = await exec('export LC_ALL=C.UTF-8; lsblk -bPo NAME,TYPE,SIZE,FSTYPE,MOUNTPOINT,UUID,ROTA,RO,RM,LABEL,MODEL,OWNER,GROUP 2>/dev/null; unset LC_ALL', execOptsLinux));
        const lines = blkStdoutToObject(stdout).split('\n');
        const data = parseLinuxBlk(lines);
        devices = data.filter((item) => {
          return (
            item.type === 'disk' &&
            item.size > 0 &&
            ((item.model !== null && item.model !== '') || (item.mount === '' && item.label === '' && item.fsType === '' && !virtualBlockDevice.test(item.name || '')))
          );
        });
      } catch {}
    }
    for (const device of devices) {
      let mediumType = '';
      const logical = sanitizeShellString(device.name || '', true);
      const bsdName = `/dev/${logical}`;
      mediumType = isSafePathSegment(logical) ? await readSysfs(`/sys/block/${logical}/queue/rotational`) : '';
      let interfaceType = device.tran ? device.tran.toUpperCase().trim() : '';
      if (interfaceType === 'NVME') {
        mediumType = '2';
        interfaceType = 'PCIe';
      }
      result.push({
        device: bsdName,
        type:
          mediumType === '0'
            ? 'SSD'
            : mediumType === '1'
              ? 'HD'
              : mediumType === '2'
                ? 'NVMe'
                : device.model && device.model.indexOf('SSD') > -1
                  ? 'SSD'
                  : device.model && device.model.indexOf('NVM') > -1
                    ? 'NVMe'
                    : 'HD',
        name: device.model || '',
        vendor: diskVendorFromModel(device.model) || (device.vendor ? device.vendor.trim() : ''),
        size: device.size || 0,
        bytesPerSector: null,
        totalCylinders: null,
        totalHeads: null,
        totalSectors: null,
        totalTracks: null,
        tracksPerCylinder: null,
        sectorsPerTrack: null,
        firmwareRevision: device.rev ? device.rev.trim() : '',
        serialNum: device.serial ? device.serial.trim() : '',
        interfaceType: interfaceType,
        smartStatus: 'unknown',
        temperature: null,
        bsdName: bsdName
      });
      cmd += `printf "\n${bsdName}|"; smartctl -H ${bsdName} | grep overall;`;
      cmdFullSmart += `${cmdFullSmart ? 'printf ",";' : ''}smartctl -a -j ${bsdName};`;
    }
    // check S.M.A.R.T. status
    try {
      // smartctl exit codes are a bit mask (e.g. 64 / 128: entries in the error / self-test log) - its JSON is valid anyway
      ({ stdout } = await execSave(cmdFullSmart, execOptsLinux));
      const data = JSON.parse(`[${stdout}]`);
      data.forEach((disk: any) => {
        const argv = disk.smartctl?.argv || [];
        const bsdName = argv[argv.length - 1];

        for (let i = 0; i < result.length; i++) {
          if (result[i].bsdName === bsdName) {
            result[i].smartStatus = disk.smart_status?.passed ? 'Ok' : disk.smart_status?.passed === false ? 'Predicted Failure' : 'unknown';
            if (disk.temperature?.current) {
              result[i].temperature = disk.temperature.current;
            }
            result[i].smartData = disk;
          }
        }
      });
      // smartctl -H below only for disks the JSON gave no status for (no output, USB bridges)
      if (result.every((disk) => disk.smartStatus !== 'unknown')) {
        cmd = '';
      }
    } catch {}
    if (cmd) {
      cmd = `${cmd}printf "\n"`;
      try {
        ({ stdout } = await exec(cmd, execOptsLinux));
        const lines = stdout.split('\n');
        lines.forEach((line) => {
          if (line) {
            const parts = line.split('|');
            if (parts.length === 2) {
              const bsdName = parts[0];
              parts[1] = parts[1].trim();
              const parts2 = parts[1].split(':');
              if (parts2.length === 2) {
                parts2[1] = parts2[1].trim();
                const status = parts2[1].toLowerCase();
                for (let i = 0; i < result.length; i++) {
                  if (result[i].bsdName === bsdName) {
                    result[i].smartStatus = status === 'passed' ? 'Ok' : status === 'failed!' ? 'Predicted Failure' : 'unknown';
                  }
                }
              }
            }
          }
        });
      } catch {}
    }
    for (let i = 0; i < result.length; i++) {
      delete result[i].bsdName;
    }
    return result;
  } catch {
    return [];
  }
};
