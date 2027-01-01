import { getValue, nextTick } from '../common';
import { MAX_BUFFER_SIZE } from '../common/const';
import { plistParser, spItems } from '../common/darwin';
import { exec, execSave } from '../common/exec';
import { applySmartData } from '../common/filesys';
import { diskVendorFromModel } from '../common/mappings';
import type { DiskLayoutData } from '../common/types';

// system_profiler and diskutil report 'Verified', 'Failing', 'Not Supported'
const SMART_STATUS: { [status: string]: string } = { verified: 'Ok', failing: 'Predicted Failure', 'not supported': 'not supported' };
export const smartStatus = (value?: string) => SMART_STATUS[(value || '').trim().toLowerCase()] || 'unknown';

// physical disks only: no APFS containers, no disk images
const PHYSICAL_DISKS = `for d in $(diskutil list physical | awk '/^\\/dev\\/disk/ {print $1}'); do diskutil info $d; done`;

// serial number of the USB device each disk belongs to
const USB_DISKS = `ioreg -r -c IOUSBHostDevice -l -w0 | grep -E '<class IOUSBHostDevice,|"(kUSBSerialNumberString|BSD Name)" ='`;

export const parseUsbDiskSerials = (stdout: string) => {
  const serials: { [device: string]: string } = {};
  let serial = '';
  for (const line of stdout.split('\n')) {
    const [, key, value] = /"(kUSBSerialNumberString|BSD Name)" = "(.*)"$/.exec(line) || [];
    if (line.includes('<class IOUSBHostDevice,')) {
      serial = '';
    } else if (key === 'BSD Name') {
      serials[value] = serial;
    } else if (key) {
      serial = value.trim();
    }
  }
  return serials;
};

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

  try {
    const [profiler, physical, usbDisks] = await Promise.all([
      exec(`system_profiler SPSerialATADataType SPNVMeDataType -xml`, { maxBuffer: MAX_BUFFER_SIZE }),
      execSave(PHYSICAL_DISKS, { maxBuffer: MAX_BUFFER_SIZE }),
      execSave(USB_DISKS, { maxBuffer: MAX_BUFFER_SIZE })
    ]);
    const data = plistParser(profiler.stdout.toString(), false);
    const diskSATA = spItems(data, 'SPSerialATADataType');
    const diskNVME = spItems(data, 'SPNVMeDataType');
    // Serial ATA Drives
    if (diskSATA?.length) {
      diskSATA.forEach((controller: any) => {
        if (controller?._items?.length) {
          controller._items.forEach((disk: any) => {
            // optical drives have no size
            if (!disk.size_in_bytes) {
              return;
            }
            result.push({
              device: disk.bsd_name,
              type: String(disk.spsata_medium_type).startsWith('Solid') ? 'SSD' : 'HD',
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
              interfaceType: disk.spsata_physical_interconnect || 'SATA',
              smartStatus: smartStatus(disk.smart_status),
              temperature: null,
              wearPercent: null
            });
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
              wearPercent: null
            });
          });
        }
      });
    }
    // SMART status of all physical disks, plus those not covered above (USB, Thunderbolt, ...)
    const usbSerials = parseUsbDiskSerials(usbDisks.stdout);
    parsePhysicalDisks(physical.stdout).forEach((disk) => {
      const known = result.find((item) => item.device === disk.device);
      if (known) {
        known.smartStatus = disk.smartStatus ? smartStatus(disk.smartStatus) : known.smartStatus;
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
        serialNum: usbSerials[disk.device] || '',
        interfaceType: disk.protocol,
        smartStatus: smartStatus(disk.smartStatus),
        temperature: null,
        wearPercent: null
      });
    });

    // full S.M.A.R.T. data - only kernel-style names may reach the shell
    const cmd = result
      .filter((disk) => /^disk\d+$/.test(disk.device))
      .map((disk) => `smartctl -a -j ${disk.device};`)
      .join('printf ",";');
    try {
      const { stdout } = await execSave(cmd, { maxBuffer: MAX_BUFFER_SIZE });
      JSON.parse(`[${stdout}]`).forEach((smart: any) => {
        const disk = result.find((item) => item.device === smart.smartctl?.argv?.slice(-1)[0]);
        if (disk) {
          applySmartData(disk, smart);
        }
      });
    } catch {}
    return result;
  } catch {
    return [];
  }
};
