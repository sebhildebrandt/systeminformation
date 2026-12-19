import { arch, cpus, freemem, hostname, release, totalmem } from 'node:os';
import { hwAcceleration } from './acceleration';
import { PLATFORM, UNKNOWN } from './const';
import { getFQDN, getUniqueMacAddresses } from './host';
import type {
  AudioData,
  BaseboardData,
  BatteryData,
  BiosData,
  ChassisData,
  CpuCacheData,
  CpuData,
  CpuTemperatureData,
  DisksIOData,
  DisplayData,
  DockerInfoData,
  FsBlockDevicesData,
  FsOpenFilesData,
  FsStatsData,
  InetChecksiteData,
  MemData,
  NetworkInterfaceData,
  NetworkStatsData,
  NpuData,
  OsData,
  PciData,
  PlatformSecurityData,
  ProcessesData,
  SerialPortData,
  SystemData,
  UsbData,
  UuidData
} from './types';

export const initBatteryResult: BatteryData = {
  cycleCount: null,
  isCharging: false,
  designedCapacity: null,
  maxCapacity: null,
  currentCapacity: 0,
  voltage: 0,
  capacityUnit: '',
  percent: 0,
  timeRemaining: null,
  acConnected: true,
  type: '',
  model: '',
  manufacturer: '',
  serial: ''
};

export const initAudioResult: AudioData = {
  id: '',
  name: '',
  manufacturer: '',
  revision: null,
  driver: null,
  default: null,
  channel: null,
  type: '',
  in: null,
  out: null,
  status: ''
};

export const initSerialPortResult: SerialPortData = {
  device: '',
  name: null,
  manufacturer: null,
  serialNumber: null,
  vendorId: null,
  productId: null,
  pnpId: null,
  type: 'unknown'
};

export const initUsbResult: UsbData = {
  id: null,
  bus: null,
  deviceId: null,
  name: null,
  type: null,
  removable: null,
  vendor: null,
  manufacturer: null,
  maxPower: null,
  serialNumber: null
};

export const initCpuResult: CpuData = {
  manufacturer: UNKNOWN,
  brand: UNKNOWN,
  vendor: '',
  family: '',
  model: '',
  stepping: '',
  revision: '',
  voltage: '',
  speed: 0,
  speedMin: 0,
  speedMax: 0,
  governor: '',
  cores: cpus().length,
  physicalCores: cpus().length,
  performanceCores: cpus().length,
  efficiencyCores: 0,
  processors: 1,
  socket: '',
  flags: '',
  virtualization: false,
  cache: null
};

export const initCpuCacheResult: CpuCacheData = {
  l1d: null,
  l1i: null,
  l2: null,
  l3: null
};

export const initCpuTemperature: CpuTemperatureData = {
  main: null,
  cores: [],
  max: null,
  socket: [],
  chipset: null
};

export const initCheckSite: InetChecksiteData = {
  url: '',
  ok: false,
  status: 404,
  ms: 0
};

export const initMemData = (): MemData => {
  const total = totalmem();
  const free = freemem();
  return {
    total,
    free,
    used: total - free,

    active: total - free, // temporarily (fallback)
    available: free, // temporarily (fallback)
    buffers: 0,
    cached: 0,
    slab: 0,
    buffcache: 0,
    reclaimable: 0,
    swaptotal: 0,
    swapused: 0,
    swapfree: 0,
    writeback: 0,
    dirty: 0,
    swapin_sec: null,
    swapout_sec: null
  };
};

export const initOsInfo = async (): Promise<OsData> => {
  return {
    platform: PLATFORM === 'win32' ? 'windows' : PLATFORM,
    distro: 'unknown',
    release: 'unknown',
    codename: '',
    kernel: release(),
    arch: arch(),
    hostname: hostname(),
    fqdn: await getFQDN(),
    codepage: '',
    logofile: '',
    serial: '',
    build: '',
    servicepack: '',
    uefi: false,
    installDate: null,
    lastUpdate: null,
    displayServer: '',
    awake: true,
    hwAcceleration: await hwAcceleration()
  };
};

export const initUUID: UuidData = {
  os: '',
  hardware: '',
  macs: getUniqueMacAddresses(),
  disks: []
};

export const initChassis: ChassisData = {
  manufacturer: '',
  model: '',
  type: '',
  version: '',
  serial: '-',
  assetTag: '-',
  sku: ''
};

export const initBaseboard: BaseboardData = {
  manufacturer: '',
  model: '',
  version: '',
  serial: '-',
  assetTag: '-',
  memMax: null,
  memSlots: null
};

export const initBios: BiosData = {
  vendor: '',
  version: '',
  releaseDate: '',
  revision: ''
};

export const initPlatformSecurity: PlatformSecurityData = {
  secureBoot: { enabled: null, level: '', setupMode: null, ca2023: null },
  securityChip: { type: '', vendor: '', model: '', specVersion: '', firmwareVersion: '' },
  dmaProtection: null,
  os: {
    accessControl: { module: '', enabled: false, mode: '', policy: '' },
    sip: null,
    ssv: null,
    vbs: null,
    hvci: null,
    lockdown: ''
  }
};

export const initSystem: SystemData = {
  manufacturer: '',
  model: 'Computer',
  version: '',
  serial: '-',
  uuid: '-',
  sku: '-',
  virtual: false
};

export const initFsOpenFiles: FsOpenFilesData = {
  max: null,
  allocated: null,
  available: null
};

export const initFsBlockDevice: FsBlockDevicesData = {
  name: '',
  identifier: '',
  type: 'disk',
  fsType: '',
  mount: '',
  size: 0,
  physical: 'HDD',
  uuid: '',
  guid: '',
  label: '',
  model: '',
  serial: '',
  removable: false,
  protocol: '',
  group: '',
  device: '',
  partUuid: '',
  partLabel: '',
  partType: '',
  partFlags: '',
  partStart: null
};

export const initFsStats: FsStatsData = {
  rx: 0,
  wx: 0,
  tx: 0,
  rx_sec: null,
  wx_sec: null,
  tx_sec: null,
  ms: 0
};

export const initDiskIo: DisksIOData = {
  rIO: 0,
  wIO: 0,
  tIO: 0,
  rIO_sec: null,
  wIO_sec: null,
  tIO_sec: null,
  rWaitTime: null,
  wWaitTime: null,
  tWaitTime: null,
  rWaitPercent: null,
  wWaitPercent: null,
  tWaitPercent: null,
  busyPercent: null,
  idlePercent: null,
  ms: 0
};

export const initDisplay: DisplayData = {
  vendor: '',
  vendorId: '',
  model: '',
  productionYear: null,
  serial: null,
  deviceName: '',
  displayId: null,
  main: false,
  mirror: false,
  builtin: false,
  connection: '',
  sizeX: null,
  sizeY: null,
  pixelDepth: null,
  resolutionX: null,
  resolutionY: null,
  currentResX: null,
  currentResY: null,
  positionX: 0,
  positionY: 0,
  workAreaResolutionX: null,
  workAreaResolutionY: null,
  workAreaPositionX: null,
  workAreaPositionY: null,
  currentRefreshRate: null,
  scale: null,
  powerState: '',
  gpu: '',
  gpuBusAddress: ''
};

export const initProcesses: ProcessesData = {
  all: 0,
  running: 0,
  blocked: 0,
  sleeping: 0,
  unknown: 0,
  list: []
};

export const initNetworkInterface: NetworkInterfaceData = {
  iface: '',
  ifaceName: '',
  vendor: '',
  model: '',
  default: false,
  ip4: '',
  ip4subnet: '',
  ip6: '',
  ip6subnet: '',
  gateway: '',
  mac: '',
  internal: true,
  virtual: false,
  operstate: 'down',
  type: '',
  duplex: '',
  mtu: 0,
  speed: 0,
  dhcp: false,
  dnsSuffix: '',
  ieee8021xAuth: '',
  ieee8021xState: '',
  carrierChanges: 0,
  bridgeMembers: []
};

export const initNpuData: NpuData = {
  vendor: '',
  name: '',
  model: '',
  cores: null,
  vendorId: '',
  deviceId: '',
  driver: ''
};

export const initPciData: PciData = {
  slot: '',
  bus: '',
  type: '',
  vendor: '',
  vendorId: '',
  model: '',
  deviceId: '',
  subVendorId: '',
  subDeviceId: '',
  revision: '',
  driver: '',
  iommuGroup: ''
};

export const initNetworkSpeed: NetworkStatsData = {
  iface: '',
  operstate: '',
  rx_bytes: 0,
  rx_packets: 0,
  rx_dropped: 0,
  rx_errors: 0,
  tx_bytes: 0,
  tx_packets: 0,
  tx_dropped: 0,
  tx_errors: 0,
  rx_sec: null,
  tx_sec: null,
  ms: 0
};

export const initDockerInfo: DockerInfoData = {
  id: '',
  containers: 0,
  containersRunning: 0,
  containersPaused: 0,
  containersStopped: 0,
  images: 0,
  driver: '',
  memoryLimit: false,
  swapLimit: false,
  kernelMemory: false,
  cpuCfsPeriod: false,
  cpuCfsQuota: false,
  cpuShares: false,
  cpuSet: false,
  ipv4Forwarding: false,
  bridgeNfIptables: false,
  bridgeNfIp6tables: false,
  debug: false,
  nfd: 0,
  oomKillDisable: false,
  ngoroutines: 0,
  systemTime: '',
  loggingDriver: '',
  cgroupDriver: '',
  nEventsListener: 0,
  kernelVersion: '',
  operatingSystem: '',
  osType: '',
  architecture: '',
  ncpu: 0,
  memTotal: 0,
  dockerRootDir: '',
  httpProxy: '',
  httpsProxy: '',
  noProxy: '',
  name: '',
  labels: [],
  experimentalBuild: false,
  serverVersion: '',
  clusterStore: '',
  clusterAdvertise: '',
  defaultRuntime: '',
  liveRestoreEnabled: false,
  isolation: '',
  initBinary: '',
  productLicense: ''
};
