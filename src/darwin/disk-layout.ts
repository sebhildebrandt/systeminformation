import { getValue, nextTick } from '../common';
import { MAX_BUFFER_SIZE } from '../common/const';
import { darwinUsbTree, plistParser, spItems } from '../common/darwin';
import { exec, execSave } from '../common/exec';
import { applySmartData } from '../common/filesys';
import { diskVendorFromModel } from '../common/mappings';
import type { DiskLayoutData } from '../common/types';

// system_profiler reports 'Verified', 'Failing', 'Not Supported'
export const smartStatus = (value?: string) => {
  const status = (value || '').trim().toLowerCase();
  return status === 'verified' ? 'OK' : status || 'unknown';
};

// physical disks only: no APFS containers, no disk images
const PHYSICAL_DISKS = `for d in $(diskutil list physical | awk '/^\\/dev\\/disk/ {print $1}'); do diskutil info $d; done`;

export const parsePhysicalDisks = (stdout: string) =>
  stdout
    .split(/^(?=\s*Device Identifier:)/m)
    .map((part) => {
      const lines = part.split('\n').map((line) => line.trim());
      return {
        device: getValue(lines, 'Device Identifier'),
        name: getValue(lines, 'Device / Media Name'),
        protocol: getValue(lines, 'Protocol'),
        size: parseInt((getValue(lines, 'Disk Size').match(/\((\d+) Bytes/i) || [])[1], 10) || 0,
        ssd: getValue(lines, 'Solid State') === 'Yes',
        smartStatus: getValue(lines, 'SMART Status')
      };
    })
    .filter((disk) => /^disk\d+$/.test(disk.device) && disk.size);

export const diskLayout = async (): Promise<DiskLayoutData[]> => {
  await nextTick();
  const result: DiskLayoutData[] = [];
  let stdout = '';
  let cmd = '';
  let cmdFullSmart = '';
  // bsd_name comes from system_profiler output - only kernel-style names may reach the shell
  const addSmartCmds = (bsdName: any) => {
    if (typeof bsdName !== 'string' || !/^disk\d+(s\d+)*$/.test(bsdName)) {
      return;
    }
    cmd += `printf "\n${bsdName}|"; diskutil info /dev/${bsdName} | grep SMART;`;
    cmdFullSmart += `${cmdFullSmart ? 'printf ",";' : ''}smartctl -a -j ${bsdName};`;
  };

  try {
    const [profiler, physical] = await Promise.all([
      exec(`system_profiler SPSerialATADataType SPNVMeDataType SPUSBDataType SPUSBHostDataType -xml`, { maxBuffer: MAX_BUFFER_SIZE }),
      execSave(PHYSICAL_DISKS, { maxBuffer: MAX_BUFFER_SIZE })
    ]);
    const data = plistParser(profiler.stdout.toString(), false);
    const diskSATA = spItems(data, 'SPSerialATADataType');
    const diskNVME = spItems(data, 'SPNVMeDataType');
    // Serial ATA Drives
    if (diskSATA?.length) {
      diskSATA.forEach((controller: any) => {
        if (controller?._items?.length) {
          // const mediumType = util.getValue(lines, 'Medium Type', ':', true).trim();
          // mediumType.startsWith('Solid') ? 'SSD' : 'HD',
          const deviceType = controller._names && controller._names.tolower().indexOf('ssd') >= 0 ? 'SSD' : 'HD'; // based on controller type
          controller._items.forEach((disk: any) => {
            result.push({
              device: disk.bsd_name,
              type: deviceType,
              name: disk._name || '',
              vendor: diskVendorFromModel(disk.device_model || disk.manufacturer || disk._name),
              size: disk.size_in_bytes,
              bytesPerSector: null,
              totalCylinders: null,
              totalHeads: null,
              totalSectors: null,
              totalTracks: null,
              tracksPerCylinder: null,
              sectorsPerTrack: null,
              firmwareRevision: disk.device_revision || '',
              serialNum: disk.device_serial || '',
              interfaceType: `PCIe ${disk.spnvme_linkwidth || ''}`.trim(), // util.getValue(lines, 'InterfaceType', ':', true).trim(),
              smartStatus: smartStatus(disk.smart_status),
              temperature: null,
              wearPercent: null,
              bsdName: disk.bsd_name
            });
            addSmartCmds(disk.bsd_name);
          });
        }
      });
    }
    // NVME Drives
    if (diskNVME?.length) {
      diskNVME.forEach((controller: any) => {
        if (controller?._items?.length) {
          controller._items.forEach((disk: any) => {
            result.push({
              device: disk.bsd_name,
              type: 'NVMe',
              name: disk._name || '',
              vendor: diskVendorFromModel(disk.device_model || disk.manufacturer || disk._name),
              size: disk.size_in_bytes,
              bytesPerSector: null,
              totalCylinders: null,
              totalHeads: null,
              totalSectors: null,
              totalTracks: null,
              tracksPerCylinder: null,
              sectorsPerTrack: null,
              firmwareRevision: disk.device_revision || '',
              serialNum: disk.device_serial || '',
              interfaceType: `PCIe ${disk.spnvme_linkwidth || ''}`.trim(),
              smartStatus: smartStatus(disk.smart_status),
              temperature: null,
              wearPercent: null,
              bsdName: disk.bsd_name
            });
            addSmartCmds(disk.bsd_name);
          });
        }
      });
    }
    // USB Drives (up to macOS 26, SPUSBHostDataType has no media)
    darwinUsbTree(data).forEach((disk: any) => {
      const media = disk.Media?.[0];
      if (!media?.size_in_bytes || !media.bsd_name) {
        return;
      }
      result.push({
        device: media.bsd_name,
        type: 'USB',
        name: disk._name || '',
        vendor: diskVendorFromModel(disk.manufacturer || disk.vendor_id || disk._name) || disk.manufacturer || '',
        size: media.size_in_bytes,
        bytesPerSector: null,
        totalCylinders: null,
        totalHeads: null,
        totalSectors: null,
        totalTracks: null,
        tracksPerCylinder: null,
        sectorsPerTrack: null,
        firmwareRevision: disk.device_revision || '',
        serialNum: disk.serial_num || '',
        interfaceType: 'USB',
        smartStatus: smartStatus(disk.smart_status),
        temperature: null,
        wearPercent: null,
        bsdName: media.bsd_name
      });
      addSmartCmds(media.bsd_name);
    });

    // physical disks not already covered above
    const known = new Set(result.map((disk) => disk.device));
    parsePhysicalDisks(physical.stdout).forEach((disk) => {
      if (known.has(disk.device)) {
        return;
      }
      result.push({
        device: disk.device,
        type: disk.protocol === 'USB' ? 'USB' : disk.ssd ? 'SSD' : 'HD',
        name: disk.name,
        vendor: diskVendorFromModel(disk.name),
        size: disk.size,
        bytesPerSector: null,
        totalCylinders: null,
        totalHeads: null,
        totalSectors: null,
        totalTracks: null,
        tracksPerCylinder: null,
        sectorsPerTrack: null,
        firmwareRevision: '',
        serialNum: '',
        interfaceType: disk.protocol,
        smartStatus: smartStatus(disk.smartStatus),
        temperature: null,
        wearPercent: null,
        bsdName: disk.device
      });
      addSmartCmds(disk.device);
    });

    // check S.M.A.R.T. status
    try {
      ({ stdout } = await execSave(cmdFullSmart, { maxBuffer: MAX_BUFFER_SIZE }));
      const data = JSON.parse(`[${stdout}]`);
      data.forEach((disk: any) => {
        const argv = disk.smartctl?.argv || [];
        const bsdName = argv[argv.length - 1];

        for (let i = 0; i < result.length; i++) {
          if (result[i].bsdName === bsdName) {
            applySmartData(result[i], disk);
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
        ({ stdout } = await exec(cmd, { maxBuffer: MAX_BUFFER_SIZE }));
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
                    result[i].smartStatus = status === 'not supported' ? status : status === 'verified' ? 'Ok' : status === 'failing' ? 'Predicted Failure' : 'unknown';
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
