import { nextTick } from './common';
import * as si from './index';

// all (quasi-)static data — mostly hardware information
export const getStaticData = async () => {
  await nextTick();
  const [
    version,
    system,
    bios,
    baseboard,
    chassis,
    os,
    uuid,
    versions,
    cpu,
    cpuFlags,
    gpu,
    displays,
    net,
    memLayout,
    diskLayout,
    audio,
    bluetooth,
    usb,
    serialPorts,
    printer,
    camera,
    keyboard,
    mouse,
    pci,
    thunderbolt,
    npu,
    wifiInterfaces,
    software,
    platformSecurity
  ] = await Promise.all([
    si.version(),
    si.system(),
    si.bios(),
    si.baseboard(),
    si.chassis(),
    si.osInfo(),
    si.uuid(),
    si.versions(),
    si.cpu(),
    si.cpuFlags(),
    si.gpu(),
    si.displays(),
    si.networkInterfaces(),
    si.memLayout(),
    si.diskLayout(),
    si.audio(),
    si.bluetoothDevices(),
    si.usb(),
    si.serialPorts(),
    si.printer(),
    si.camera(),
    si.keyboard(),
    si.mouse(),
    si.pci(),
    si.thunderbolt(),
    si.npu(),
    si.wifiInterfaces(),
    si.software(),
    si.platformSecurity()
  ]);
  return {
    version,
    system,
    bios,
    baseboard,
    chassis,
    os,
    uuid,
    versions,
    cpu: { ...cpu, flags: cpuFlags },
    gpu,
    displays,
    net,
    memLayout,
    diskLayout,
    audio,
    bluetooth,
    usb,
    serialPorts,
    printer,
    camera,
    keyboard,
    mouse,
    pci,
    thunderbolt,
    npu,
    wifiInterfaces,
    software,
    platformSecurity
  };
};

// all dynamic data — e.g. for monitoring agents
// - serviceNames: services to monitor, comma separated or array e.g. "mysql, apache, postgresql" ('*' = all)
// - interfaces:   network interfaces to monitor (default: first external interface)
export const getDynamicData = async (serviceNames: string | string[] = '', interfaces: string | string[] = '') => {
  await nextTick();
  const [
    time,
    cpuCurrentSpeed,
    users,
    processes,
    currentLoad,
    temp,
    fans,
    networkStats,
    networkConnections,
    mem,
    battery,
    services,
    fsSize,
    fsStats,
    disksIO,
    wifiNetworks,
    wifiConnections,
    fsOpenFiles,
    blockDevices,
    inetLatency
  ] = await Promise.all([
    si.time(),
    si.cpuCurrentSpeed(),
    si.users(),
    si.processes(),
    si.cpuCurrentLoad(),
    si.cpuTemperature(),
    si.fans(),
    (async () => si.networkStats(interfaces || (await si.networkInterfaceDefault()) || '*'))(),
    si.networkConnections(),
    si.mem(),
    si.battery(),
    si.services(serviceNames || '*'),
    si.fsSize(),
    si.fsStats(),
    si.disksIO(),
    si.wifiNetworks(),
    si.wifiConnections(),
    si.fsOpenFiles(),
    si.blockDevices(),
    si.inetLatency('8.8.8.8')
  ]);
  return {
    time,
    node: process.versions.node,
    v8: process.versions.v8,
    cpuCurrentSpeed,
    users,
    processes,
    currentLoad,
    temp,
    fans,
    networkStats,
    networkConnections,
    mem,
    battery,
    services,
    fsSize,
    fsStats,
    disksIO,
    wifiNetworks,
    wifiConnections,
    fsOpenFiles,
    blockDevices,
    inetLatency
  };
};

// all data at once (static + dynamic)
export const getAllData = async (serviceNames: string | string[] = '', interfaces: string | string[] = '') => {
  return { ...(await getStaticData()), ...(await getDynamicData(serviceNames, interfaces)) };
};
