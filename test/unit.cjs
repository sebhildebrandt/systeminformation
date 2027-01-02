// Host independent checks of sanitizers and parsers against fixed sample output - run after `npm run build`
const assert = require('node:assert');
const security = require('../dist/common/security.js');
const filesys = require('../dist/common/filesys.js');
const parse = require('../dist/common/parse.js');
const exec = require('../dist/common/exec.js');
const { parseWinCache } = require('../dist/windows/cpu-cache.js');
const si = require('../dist/index.js');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// mocked execSave: returns the stdout of the first matching command
const withExecSave = async (outputs, fn) => {
  const orig = exec.execSave;
  exec.execSave = async (cmd) => ({ stdout: (outputs.find(([match]) => cmd.includes(match)) || ['', ''])[1], stderr: '' });
  try {
    return await fn();
  } finally {
    exec.execSave = orig;
  }
};

test('sanitizeHost / sanitizeUrl', () => {
  assert.strictEqual(security.sanitizeHost('example.com'), 'example.com');
  assert.strictEqual(security.sanitizeHost('-c9'), '');
  assert.strictEqual(security.sanitizeHost('file:x'), '');
  assert.ok(!/[;&|$`]/.test(security.sanitizeHost('8.8.8.8; rm -rf /')));
  // a manipulated String.prototype must fail closed
  const orig = String.prototype.toLowerCase;
  String.prototype.toLowerCase = function () {
    const r = orig.call(this);
    return r === 'a' ? 'aa' : r;
  };
  try {
    assert.strictEqual(security.sanitizeUrl('file:x'), '');
  } finally {
    String.prototype.toLowerCase = orig;
  }
});

test('isSafePathSegment', () => {
  assert.strictEqual(security.isSafePathSegment('sda'), true);
  for (const s of ['', '.', '..', '../sda', 'a/b', 'a\0b']) {
    assert.strictEqual(security.isSafePathSegment(s), false, JSON.stringify(s));
  }
});

test('lsblk -P parsing (escaped values, quotes, empty fields)', () => {
  const stdout = [
    'NAME="sda" TYPE="disk" SIZE="1000" FSTYPE="" MOUNTPOINT="" UUID="" ROTA="0" RO="0" RM="0" TRAN="sata" SERIAL="S1" LABEL="" MODEL="Disk\\x20A" OWNER=""',
    'NAME="sda1" TYPE="part" SIZE="500" FSTYPE="ext4" MOUNTPOINT="/mnt/my\\x20disk" UUID="u1" ROTA="0" RO="0" RM="0" TRAN="" SERIAL="" LABEL="Gr\\xc3\\xbcn\\x22x" MODEL="" OWNER=""'
  ].join('\n');
  const r = filesys.parseLinuxBlk(filesys.blkStdoutToObject(stdout).split('\n'));
  assert.strictEqual(r.length, 2);
  assert.strictEqual(r[0].model, 'Disk A');
  assert.strictEqual(r[1].mount, '/mnt/my disk');
  assert.strictEqual(r[1].label, 'Grün"x');
});

test('calcProcStatLinux: comm with ") " and CPU baseline per pid', () => {
  // pid (comm) state ppid ... utime(14) stime(15) ... num_threads(20) ... processor(39)
  const fields = (utime) => ['S', '1', ...Array(9).fill('0'), String(utime), '5', ...Array(4).fill('0'), '7', ...Array(18).fill('0'), '3'];
  const line = (utime) => `42 (a) b) ${fields(utime).join(' ')}`;
  const first = parse.calcProcStatLinux(line(100), 1000, { all: 0, list: {} });
  assert.strictEqual(first.pid, 42);
  assert.strictEqual(first.threads, 7);
  assert.strictEqual(first.cpuCore, 3);
  // the pid baseline keeps its own 'all': 50 jiffies of 1000 since then = 5 %
  const list = parse.mergeCpuBaseline({}, { 42: { utime: 100, stime: 5, all: 1000 } });
  const second = parse.calcProcStatLinux(line(150), 2000, { all: 1900, list });
  assert.strictEqual(Math.round(second.cpuu), 5);
});

test('parseWinCache: unified L1 in bytes', () => {
  const r = parseWinCache({ L2CacheSize: 2048, L3CacheSize: 16384 }, [{ CacheType: 5, Level: 3, InstalledSize: 512 }]);
  assert.strictEqual(r.l1d, 256 * 1024);
  assert.strictEqual(r.l1i, 256 * 1024);
  // two sockets: summed like split L1
  const r2 = parseWinCache({}, [{ CacheType: 5, Level: 3, InstalledSize: 512 }, { CacheType: 5, Level: 3, InstalledSize: 512 }]);
  assert.strictEqual(r2.l1d, 512 * 1024);
});

test('inodeUsage: null without or with implausible inode counts', () => {
  const none = { inodes: null, inodesUsed: null, inodesUse: null };
  assert.deepStrictEqual(filesys.inodeUsage(1000, 750), { inodes: 1000, inodesUsed: 250, inodesUse: 25 });
  assert.deepStrictEqual(filesys.inodeUsage(1000, 0), { inodes: 1000, inodesUsed: 1000, inodesUse: 100 });
  assert.deepStrictEqual(filesys.inodeUsage(1000, 1000), { inodes: 1000, inodesUsed: 0, inodesUse: 0 });
  assert.deepStrictEqual(filesys.inodeUsage(0, 0), none);
  assert.deepStrictEqual(filesys.inodeUsage(10, 11), none);
  assert.deepStrictEqual(filesys.inodeUsage(undefined, undefined), none);
});

// runs fsSize() for the given platform with mocked mounts, df and statfs - returns the result and the mounts statfs() was called for
const mockedFsSize = async (platform, { mounts = '', df = '', drives = [] }) => {
  const consts = require('../dist/common/const.js');
  const files = require('../dist/common/files.js');
  const fsp = require('node:fs/promises');
  const { fsSize } = require('../dist/linux/fs-size.js');
  const platforms = ['LINUX', 'DARWIN', 'FREEBSD', 'NETBSD', 'OPENBSD'];
  const saved = [consts, files, fsp, exec].map((mod) => [mod, { ...mod }]);
  const called = [];
  platforms.forEach((name) => {
    consts[name] = name === platform;
  });
  files.readFileLines = async () => mounts.split('\n');
  fsp.stat = async (mount) => ({ dev: mount });
  fsp.statfs = async (mount) => {
    called.push(mount);
    return { bsize: 1024, blocks: 100, bfree: 60, bavail: 60, files: 100, ffree: 60 };
  };
  exec.exec = async (cmd) => ({ stdout: cmd === 'mount' ? mounts : '', stderr: '' });
  exec.execSave = async () => ({ stdout: df, stderr: '' });
  try {
    return { result: await fsSize(drives), called };
  } finally {
    platforms.forEach((name) => {
      consts[name] = saved[0][1][name];
    });
    files.readFileLines = saved[1][1].readFileLines;
    fsp.stat = saved[2][1].stat;
    fsp.statfs = saved[2][1].statfs;
    exec.exec = saved[3][1].exec;
    exec.execSave = saved[3][1].execSave;
  }
};

test('fsSize: no statfs() on network and FUSE mounts (macOS)', async () => {
  const entries = [
    ['/dev/disk1', '/', 'apfs'],
    ['srv:/x', '/nfs', 'nfs'],
    ['//u@h/s', '/smb', 'smbfs'],
    ['/dev/disk9', '/fuse', 'macfuse_ext4']
  ];
  const { result, called } = await mockedFsSize('DARWIN', {
    mounts: entries.map(([fs, mount, type]) => `${fs} on ${mount} (${type}, local)`).join('\n'),
    df: ['Filesystem 1024-blocks Used Available Capacity Mounted on', ...entries.map(([fs, mount]) => `${fs} 100 40 60 40% ${mount}`)].join('\n')
  });
  assert.deepStrictEqual(called, ['/']);
  assert.deepStrictEqual(
    result.map((item) => item.inodesUsed),
    [40, null, null, null]
  );
});

test('fsSize: dead nfs mount (linux)', async () => {
  const mounts = '/dev/sda1 / ext4 rw,relatime 0 0\nsrv:/x /nfs nfs4 rw,hard 0 0';
  // df timed out: no output, local entries survive
  const dead = await mockedFsSize('LINUX', { mounts });
  assert.deepStrictEqual(dead.called, ['/']);
  assert.deepStrictEqual(
    dead.result.map((item) => item.mount),
    ['/']
  );
  // df answered: nfs is listed with inodes
  const df = 'Filesystem Type 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 ext4 100 40 60 40% /\nsrv:/x nfs4 100 40 60 40% /nfs';
  const alive = await mockedFsSize('LINUX', { mounts, df });
  assert.deepStrictEqual(
    alive.result.map((item) => [item.mount, item.inodesUsed]),
    [
      ['/', 40],
      ['/nfs', 40]
    ]
  );
  // nfs not requested: no df needed
  const local = await mockedFsSize('LINUX', { mounts, df, drives: ['sda1'] });
  assert.deepStrictEqual(local.called, ['/']);
  assert.strictEqual(local.result.length, 1);
});

test('ioreg block statistics read by key, with BSD name (macOS)', () => {
  const { parseIoregBlockStatistics } = require('../dist/common/darwin.js');
  const stdout = [
    '+-o IOBlockStorageDriver  <class IOBlockStorageDriver>',
    '      "Statistics" = {"Operations (Write)"=1,"Bytes (Read)"=2}',
    '+-o IOBlockStorageDriver  <class IOBlockStorageDriver>',
    '  |   "Statistics" = {"Bytes (Write)"=5,"Operations (Read)"=7,"Latency Time (Read)"=0,"Bytes (Read)"=9,"Operations (Write)"=3}',
    '  +-o APPLE SSD Media  <class IOMedia>',
    '        "BSD Name" = "disk0"'
  ].join('\n');
  const r = parseIoregBlockStatistics(stdout);
  assert.deepStrictEqual(r.map((d) => d.bsdName), ['', 'disk0']);
  assert.strictEqual(r[0].stats['Bytes (Read)'], 2);
  assert.deepStrictEqual([r[1].stats['Bytes (Read)'], r[1].stats['Bytes (Write)'], r[1].stats['Operations (Read)'], r[1].stats['Operations (Write)']], [9, 5, 7, 3]);
});

test('disksIO per disk: deltas, new, removed and replaced disk', () => {
  const { _disk_io, calcDiskIO } = require('../dist/common/filesys.js');
  const reset = () => { for (const key of Object.keys(_disk_io)) delete _disk_io[key]; };
  const disk = (name, n, busyTime = null) => ({ name, device: `/dev/${name}`, rIO: n, wIO: 2 * n, rx: 512 * n, wx: 1024 * n, busyTime });
  const next = (...disks) => {
    if (_disk_io.ms) _disk_io.ms -= 1000;
    const sum = (key) => disks.reduce((total, d) => total + d[key], 0);
    return calcDiskIO(sum('rIO'), sum('wIO'), 0, 0, 0, null, disks);
  };
  const near = (value, expected) => assert.ok(Math.abs(value - expected) <= expected * 0.1, `${value} is not about ${expected}`);
  reset();
  try {
    const first = next(disk('sda', 100, 0), disk('sdb', 50));
    assert.deepStrictEqual(first.disks.map((d) => [d.tIO, d.tx, d.rIO_sec, d.tx_sec, d.busyPercent]), [[300, 153600, null, null, null], [150, 76800, null, null, null]]);
    const second = next(disk('sda', 200, 500), disk('sdb', 50), disk('sdc', 10));
    near(second.disks[0].rIO_sec, 100);
    near(second.disks[0].tx_sec, 153600);
    near(second.disks[0].busyPercent, 50);
    assert.strictEqual(second.disks[1].tIO_sec, 0);
    assert.strictEqual(second.disks[2].tIO_sec, null);
    assert.strictEqual(second.disks.reduce((total, d) => total + d.tIO, 0), second.tIO);
    const cached = calcDiskIO(0, 0, 0, 0, 0);
    assert.deepStrictEqual(cached, second);
    cached.disks[0].rIO = -1;
    assert.strictEqual(calcDiskIO(0, 0, 0, 0, 0).disks[0].rIO, 200);
    const third = next(disk('sda', 5, 10));
    assert.strictEqual(third.disks.length, 1);
    // removed or replaced disk: no negative totals
    assert.deepStrictEqual([third.rIO, third.rIO_sec, third.tIO_sec, third.rWaitTime, third.tWaitPercent], [5, null, null, null, null]);
    next(disk('sda', 5), disk('sdb', 1));
    assert.strictEqual(next(disk('sda', 50)).rIO_sec, null);
    near(next(disk('sda', 150)).rIO_sec, 100);
    assert.deepStrictEqual([third.disks[0].rIO_sec, third.disks[0].tx_sec, third.disks[0].busyPercent], [null, null, null]);
  } finally {
    reset();
  }
});

test('disksIO per disk: perf counter instances (windows)', () => {
  const { parseDiskCounters } = require('../dist/windows/disks-io.js');
  const r = parseDiskCounters([
    { Name: '0 C: D:', DiskReadsPersec: 7, DiskWritesPersec: 3, DiskReadBytesPersec: 4096, DiskWriteBytesPersec: 512, PercentIdleTime: 40000, PercentIdleTime_Base: 100000 },
    { Name: '12', DiskReadsPersec: 1, DiskWritesPersec: 2, DiskReadBytesPersec: 3, DiskWriteBytesPersec: 4 },
    { Name: '_Total', DiskReadsPersec: 8, DiskWritesPersec: 5 }
  ]);
  assert.deepStrictEqual(r, [
    { name: '0 C: D:', device: '\\\\.\\PHYSICALDRIVE0', rIO: 7, wIO: 3, rx: 4096, wx: 512, busyTime: 6 },
    { name: '12', device: '\\\\.\\PHYSICALDRIVE12', rIO: 1, wIO: 2, rx: 3, wx: 4, busyTime: null }
  ]);
});

test('disksIO per disk: sysfs block devices, nvme multipath (linux)', () => {
  const { execFileSync } = require('node:child_process');
  const script = `
    const fsp = require('node:fs/promises');
    const readdir = fsp.readdir, readFile = fsp.readFile;
    const stat = {
      sda: '10 1 100 5 20 2 200 6 0 7 11', 'cciss!c0d0': '1 0 2 0 3 0 4 0 0 0 0',
      nvme0n1: '0 0 0 0 0 0 0 0 0 0 0', nvme0c0n1: '1 0 10 0 2 0 20 0 0 3 0', nvme0c1n1: '4 0 40 0 5 0 50 0 0 6 0',
      nvme1n1: '8 0 80 0 9 0 90 0 0 1 0', nvme1c0n1: '8 0 80 0 9 0 90 0 0 1 0'
    };
    fsp.readdir = async (p, ...a) => (p === '/sys/block' ? ['loop0', 'dm-0', ...Object.keys(stat)] : readdir(p, ...a));
    fsp.readFile = async (p, ...a) => (String(p).startsWith('/sys/block/') ? stat[String(p).split('/')[3]] : readFile(p, ...a));
    require(${JSON.stringify(require.resolve('../dist/linux/disks-io.js'))}).disksIO().then((d) => { console.log(JSON.stringify(d)); process.exit(0); });`;
  const r = JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
  assert.deepStrictEqual([r.rIO, r.wIO], [24, 39]);
  assert.deepStrictEqual(r.disks.map((d) => [d.name, d.device, d.rIO, d.wIO, d.rx, d.wx]), [
    ['sda', '/dev/sda', 10, 20, 51200, 102400],
    ['cciss/c0d0', '/dev/cciss/c0d0', 1, 3, 1024, 2048],
    // nvme multipath: paths are not listed, summed up if the disk itself has no counters
    ['nvme0n1', '/dev/nvme0n1', 5, 7, 25600, 35840],
    ['nvme1n1', '/dev/nvme1n1', 8, 9, 40960, 46080]
  ]);
});

test('mergeControllerNvidia keeps 0 readings, drops NaN', () => {
  const { mergeControllerNvidia } = require('../dist/common/nvidia.js');
  const r = mergeControllerNvidia({}, { utilizationGpu: 0, fanSpeed: 0, utilizationMemory: Number.NaN });
  assert.strictEqual(r.utilizationGpu, 0);
  assert.strictEqual(r.fanSpeed, 0);
  assert.ok(!('utilizationMemory' in r));
});

test('drm: same connector name on two gpus (linux)', async () => {
  // fake sysfs needs ':' in directory names and symlinks
  if (process.platform === 'win32') return 'skipped (windows)';
  const fs = require('node:fs');
  const path = require('node:path');
  const { drmConnectorInfo, drmDisplays } = require('../dist/linux/displays.js');
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'drm-'));
  try {
    for (const [card, bus] of [['card0', '0000:00:02.0'], ['card1', '0000:01:00.0']]) {
      fs.mkdirSync(path.join(root, 'dev', bus), { recursive: true });
      fs.mkdirSync(path.join(root, card));
      fs.symlinkSync(path.join(root, 'dev', bus), path.join(root, card, 'device'));
      fs.mkdirSync(path.join(root, `${card}-HDMI-A-1`));
      fs.writeFileSync(path.join(root, `${card}-HDMI-A-1`, 'status'), card === 'card0' ? 'connected\n' : 'disconnected\n');
    }
    assert.strictEqual((await drmConnectorInfo(root)).get('hdmi-1').gpuBusAddress, '');
    const d = await drmDisplays(root);
    assert.strictEqual(d.length, 1);
    assert.strictEqual(d[0].gpuBusAddress, '00:02.0');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('netsh wlan show interfaces: two adapters (windows)', async () => {
  const { ps } = require('../dist/common/windows.js');
  const block = (name, desc, guid, mac, state, ssid) =>
    [`    Name                   : ${name}`, `    Description            : ${desc}`, `    GUID                   : ${guid}`, `    Physical address       : ${mac}`, `    State                  : ${state}`]
      .concat(ssid ? [`    SSID                   : ${ssid}`, '    BSSID                  : 11:22:33:44:55:66', '    Radio type             : 802.11ax', '    Channel                : 36', '    Signal                 : 80%'] : [])
      .join('\r\n');
  const stdout = ['', 'There are 2 interfaces on the system:', '', block('Wi-Fi', 'Intel AX200', 'g1', 'aa:aa:aa:aa:aa:aa', 'disconnected'), '', block('Wi-Fi 2', 'USB Adapter', 'g2', 'bb:bb:bb:bb:bb:bb', 'connected', 'Net'), '', '    Hosted network status  : Not available', ''].join('\r\n');
  const orig = ps.exec;
  ps.exec = async () => stdout;
  try {
    const ifaces = await require('../dist/windows/wifi-interfaces.js').wifiInterfaces();
    assert.deepStrictEqual(ifaces.map((i) => i.networkInterface), ['Wi-Fi', 'Wi-Fi 2']);
    const conns = await require('../dist/windows/wifi-connections.js').wifiConnections();
    assert.strictEqual(conns.length, 1);
    assert.strictEqual(conns[0].networkInterface, 'Wi-Fi 2');
    assert.strictEqual(conns[0].model, 'USB Adapter');
    assert.strictEqual(conns[0].channel, 36);
  } finally {
    ps.exec = orig;
  }
});

test('netsh wlan show networks: channel with and without Band line (windows)', async () => {
  const { ps } = require('../dist/common/windows.js');
  const { EOL } = require('node:os');
  const net = (ssid, bssid, band) =>
    [`SSID 1 : ${ssid}`, '    Network type            : Infrastructure', '    Authentication          : WPA2-Personal', '    Encryption              : CCMP', `    BSSID 1                 : ${bssid}`, '         Signal             : 80%', '         Radio type         : 802.11ax']
      .concat(band ? ['         Band               : 5 GHz'] : [])
      .concat(['         Channel            : 36', '         Basic rates (Mbps) : 6 12 24', '         Other rates (Mbps) : 9 18 36'])
      .join(EOL);
  const stdout = ['Interface name : Wi-Fi', 'There are 2 networks currently visible.', '', net('A', 'aa:aa:aa:aa:aa:aa', true), '', net('B', 'bb:bb:bb:bb:bb:bb', false), ''].join(EOL);
  const orig = ps.exec;
  ps.exec = async () => stdout;
  try {
    const r = await require('../dist/windows/wifi-networks.js').wifiNetworks();
    assert.deepStrictEqual(r.map((n) => [n.ssid, n.channel, n.frequency]), [['A', 36, 5180], ['B', 36, 5180]]);
  } finally {
    ps.exec = orig;
  }
});

test('bluetoothTypeLabel: most specific match wins', () => {
  const { bluetoothTypeLabel } = require('../dist/common/mappings.js');
  assert.strictEqual(bluetoothTypeLabel('Headphones'), 'Headset');
  assert.strictEqual(bluetoothTypeLabel('Microphone'), 'Microphone');
  assert.strictEqual(bluetoothTypeLabel('iPhone'), 'Phone');
  assert.strictEqual(bluetoothTypeLabel('Keyboard and Mouse Combo'), 'Mouse');
});

test('audioTypeLabel: most specific match wins', () => {
  const { audioTypeLabel } = require('../dist/common/mappings.js');
  assert.strictEqual(audioTypeLabel('Jabra Headset Mic'), 'Microphone');
  assert.strictEqual(audioTypeLabel('Mikrofon von iPhone', true, false), 'Microphone');
  assert.strictEqual(audioTypeLabel('Headphones (Realtek)', false, true), 'Headset');
  assert.strictEqual(audioTypeLabel('iPhone'), 'Phone');
  assert.strictEqual(audioTypeLabel('Microsoft Teams Audio', false, true), 'Speaker');
});

test('audioDarwinChannelLabel: transport wins over the name (macOS)', () => {
  const { audioDarwinChannelLabel } = require('../dist/common/mappings.js');
  assert.strictEqual(audioDarwinChannelLabel('coreaudio_device_type_bluetooth airpods pro'), 'Bluetooth');
  assert.strictEqual(audioDarwinChannelLabel('coreaudio_device_type_usb dell hdmi'), 'USB');
  assert.strictEqual(audioDarwinChannelLabel('coreaudio_device_type_builtin macbook'), 'Built-In');
});

test('networkConnections: netstat -na format (bsd)', () => {
  const { parseBsdNetstat } = require('../dist/linux/network-connections.js');
  const r = parseBsdNetstat(['tcp4       0      0 192.168.1.10.22        192.168.1.2.54321      ESTABLISHED', 'tcp6       0      0 *.22                   *.*                    LISTEN', 'tcp6       0      0 fe80::1%lo0.631        *.*                    LISTEN'].join('\n'));
  assert.deepStrictEqual(
    r.map((c) => [c.localAddress, c.localPort, c.peerAddress, c.peerPort, c.state]),
    [
      ['192.168.1.10', '22', '192.168.1.2', '54321', 'ESTABLISHED'],
      ['*', '22', '*', '*', 'LISTEN'],
      ['fe80::1%lo0', '631', '*', '*', 'LISTEN']
    ]
  );
});

test('parseSwapinfo: swapinfo -k (bsd)', () => {
  const { parseSwapinfo } = require('../dist/bsd/mem.js');
  const out = ['Device          1K-blocks     Used    Avail Capacity', '/dev/ada0p3       2097152    10240  2086912     0%', '/dev/md99         1048576        0  1048576     0%', 'Total             3145728    10240  3135488     0%'].join('\n');
  assert.deepStrictEqual(parseSwapinfo(out), { total: 3145728 * 1024, used: 10240 * 1024 });
  assert.deepStrictEqual(parseSwapinfo(''), { total: 0, used: 0 });
});

test('darwinWifiSecurity: system_profiler security modes (macOS)', () => {
  const { darwinWifiSecurity } = require('../dist/common/darwin.js');
  const cases = {
    spairport_security_mode_wpa2_personal: 'WPA2',
    spairport_security_mode_wpa2_personal_mixed: 'WPA/WPA2',
    pairport_security_mode_wpa3_transition: 'WPA2/WPA3',
    spairport_security_mode_wpa3_personal: 'WPA3',
    spairport_security_mode_wpa2_enterprise: 'WPA2 EAP',
    spairport_security_mode_wep: 'WEP',
    spairport_security_mode_none: '',
    '': ''
  };
  for (const [mode, expected] of Object.entries(cases)) {
    assert.strictEqual(darwinWifiSecurity(mode), expected, mode);
  }
});

test('pruneNetworkStats drops gone interfaces, keeps all on an empty list', () => {
  const { pruneNetworkStats } = require('../dist/common/network.js');
  const cache = { eth0: {}, veth1: {}, veth2: {} };
  pruneNetworkStats(cache, []);
  assert.deepStrictEqual(Object.keys(cache), ['eth0', 'veth1', 'veth2']);
  pruneNetworkStats(cache, ['eth0', 'lo']);
  assert.deepStrictEqual(Object.keys(cache), ['eth0']);
});

test('networkConnections: ss pid (linux)', async () => {
  const { networkConnections } = require('../dist/linux/network-connections.js');
  const r = await withExecSave([['ss -tunap', 'tcp ESTAB 0 0 127.0.0.1:3000 127.0.0.1:51234 users:(("node",pid=244,fd=20))']], networkConnections);
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].pid, 244);
  assert.strictEqual(r[0].process, 'node');
  assert.strictEqual(r[0].state, 'ESTABLISHED');
});

test('networkConnections: netstat header lines skipped (windows)', async () => {
  const { networkConnections } = require('../dist/windows/network-connections.js');
  const stdout = [
    '',
    'Active Connections',
    '',
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1004',
    '  UDP    0.0.0.0:5353           *:*                                    2264'
  ].join('\r\n');
  const r = await withExecSave([['netstat -nao', stdout]], networkConnections);
  assert.deepStrictEqual(
    r.map((c) => [c.protocol, c.localPort, c.pid]),
    [
      ['tcp', '135', 1004],
      ['udp', '5353', 2264]
    ]
  );
});

test('inetChecksite: only http(s), no network for other schemes', async () => {
  for (const url of ['file:///etc/passwd', 'gopher://x', 'javascript:alert(1)', '']) {
    const r = await si.inetChecksite(url);
    assert.strictEqual(r.ok, false, url);
    assert.strictEqual(r.status, 404, url);
  }
});

test('docker stacks, ports, updates', async () => {
  const { DockerSocket } = require('../dist/docker-socket.js');
  const { dockerStacks, dockerPorts, dockerUpdates, dockerContainers } = require('../dist/docker.js');
  const compose = (project, service, files) => ({
    'com.docker.compose.project': project,
    'com.docker.compose.service': service,
    'com.docker.compose.project.working_dir': `/srv/${project}`,
    'com.docker.compose.project.config_files': files
  });
  const list = [
    { Id: 'a1', Names: ['/web'], State: 'running', Labels: compose('shop', 'web', '/srv/a.yml,/srv/b.yml'), Ports: [{ IP: '0.0.0.0', PrivatePort: 80, PublicPort: 8080, Type: 'tcp' }, { IP: '::', PrivatePort: 80, PublicPort: 8080, Type: 'tcp' }, { IP: '::', PrivatePort: 81, PublicPort: 8081, Type: 'tcp' }, { PrivatePort: 443, Type: 'tcp' }] },
    { Id: 'a2', Names: ['/db'], State: 'exited', Labels: compose('shop', 'db', '/srv/a.yml'), Ports: [] },
    { Id: 'a3', Names: ['/dns'], State: 'running', Labels: compose('__proto__', 'dns', ''), Ports: [{ IP: '127.0.0.1', PrivatePort: 53, PublicPort: 53, Type: 'udp' }] },
    { Id: 'a4', Names: ['/plain'], State: 'running', Labels: null, Ports: null }
  ];
  const inspect = {
    a1: { Id: 'a1', Name: '/web', Image: 'sha256:old', Config: { Image: 'nginx:1' } },
    a2: { Id: 'a2', Name: '/db', Image: 'sha256:cur', Config: { Image: 'postgres:16' }, HostConfig: { PortBindings: { '5432/tcp': [{ HostIp: '', HostPort: '8080' }, { HostIp: '', HostPort: '' }], '1/udp': null } } },
    a3: { Id: 'a3', Name: '/dns', Image: 'sha256:cur', Config: { Image: 'dns@sha256:d2' } },
    a4: { Id: 'a4', Name: '/plain', Image: 'sha256:local', Config: { Image: 'plain' } },
    a5: { Id: 'a5', Name: '/priv', Image: 'sha256:cur', Config: { Image: 'private/x:1' } },
    Web2: { Id: 'a6', Name: '/Web2', Image: 'sha256:cur', Config: { Image: 'nginx:1' } }
  };
  const asked = [];
  const original = {};
  const mock = {
    listContainers: async (all) => list.filter((c) => all || c.State === 'running'),
    getInspect: async (id) => inspect[id] || '',
    inspectImage: async (id) => ({ RepoDigests: { 'sha256:old': ['nginx@sha256:d1'], 'sha256:cur': ['x@sha256:d0', 'nginx@sha256:d2'] }[id] || [] }),
    getDistribution: async (image) => {
      asked.push(image);
      return image === 'private/x:1' ? '' : { Descriptor: { digest: 'sha256:d2' } };
    }
  };
  for (const key of Object.keys(mock)) {
    original[key] = DockerSocket.prototype[key];
    DockerSocket.prototype[key] = mock[key];
  }
  try {
    const stacks = await dockerStacks();
    assert.deepStrictEqual(stacks.map((s) => [s.name, s.workingDir, s.configFiles, s.services, s.containersRunning, s.containersTotal]), [
      ['__proto__', '/srv/__proto__', [], ['dns'], 1, 1],
      ['shop', '/srv/shop', ['/srv/a.yml', '/srv/b.yml'], ['db', 'web'], 1, 2]
    ]);
    assert.deepStrictEqual(stacks[1].containers[1], { id: 'a2', name: 'db', service: 'db', state: 'exited' });

    const port = (p) => [p.ip, p.port, p.protocol, p.containerPort, p.containerName, p.state];
    const running = [['127.0.0.1', 53, 'udp', 53, 'dns', 'running'], ['0.0.0.0', 8080, 'tcp', 80, 'web', 'running'], ['::', 8081, 'tcp', 81, 'web', 'running']];
    const sorted = (rows) => rows.map(String).sort();
    assert.deepStrictEqual(sorted((await dockerPorts()).map(port)), sorted(running));
    const all = (await dockerPorts(true)).map(port);
    assert.deepStrictEqual(sorted(all), sorted([...running, ['0.0.0.0', 8080, 'tcp', 5432, 'db', 'exited']]));
    assert.deepStrictEqual(all.map((p) => p[1]), [53, 8080, 8080, 8081]);

    const updates = await dockerUpdates(['a1', 'a2', 'a3', 'a4', 'a5', 'Web2', 'missing']);
    assert.deepStrictEqual(updates.map((u) => [u.name, u.updateAvailable]), [['web', true], ['db', false], ['dns', null], ['plain', null], ['priv', null], ['Web2', false]]);
    assert.deepStrictEqual(updates[0], { id: 'a1', name: 'web', image: 'nginx:1', currentDigest: 'sha256:d1', latestDigest: 'sha256:d2', updateAvailable: true });
    assert.deepStrictEqual(asked.sort(), ['nginx:1', 'postgres:16', 'private/x:1']);

    assert.deepStrictEqual((await dockerContainers()).find((c) => c.name === 'plain').ports, []);
  } finally {
    Object.assign(DockerSocket.prototype, original);
  }
});

test('commands never run from the working directory of the caller (relative PATH entry)', () => {
  if (process.platform === 'win32') return;
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'si-cwd-'));
  try {
    fs.writeFileSync(path.join(dir, 'ip'), '#!/bin/sh\necho called > "$SI_MARKER"\n', { mode: 0o755 });
    const marker = path.join(dir, 'marker');
    const script = `
      Object.defineProperty(process, 'platform', { value: 'linux' });
      require('node:os').networkInterfaces = () => ({ eth0: [{ mac: '02:00:00:00:00:00', internal: false }] });
      require(${JSON.stringify(path.join(__dirname, '..', 'dist', 'common', 'host.js'))}).getUniqueMacAddresses();`;
    require('node:child_process').execFileSync(process.execPath, ['-e', script], { cwd: dir, env: { ...process.env, PATH: `.:${process.env.PATH}`, SI_MARKER: marker } });
    assert.strictEqual(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MAC fallback: interface names of containers and VLANs (eth0@if34), LANG codepage', () => {
  const dist = require('node:path').join(__dirname, '..', 'dist', 'common');
  const script = `
    Object.defineProperty(process, 'platform', { value: 'linux' });
    require('node:os').networkInterfaces = () => ({ eth0: [{ mac: '02:00:00:00:00:00', internal: false }], eth1: [{ mac: '00:00:00:00:00:00', internal: false }] });
    require('node:child_process').execSync = () => '11: eth0@if34: <UP> mtu 1500\\n    link/ether aa:bb:cc:00:00:01 brd ff:ff:ff:ff:ff:ff\\n12: eth1: <UP> mtu 1500\\n    link/ether aa:bb:cc:00:00:02 brd ff:ff:ff:ff:ff:ff\\n';
    console.log(JSON.stringify([require(${JSON.stringify(`${dist}/host.js`)}).getUniqueMacAddresses(), require(${JSON.stringify(`${dist}/codepage.js`)}).getCodepage()]));`;
  const run = (LANG) => JSON.parse(require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { ...process.env, LANG } }));
  assert.deepStrictEqual(run('de_DE.ISO8859-1'), [['aa:bb:cc:00:00:01', 'aa:bb:cc:00:00:02'], 'ISO8859-1']);
  assert.strictEqual(run('')[1], 'UTF-8');
});

test('versions: recorded outputs of table driven tools', () => {
  const { TOOLS } = require('../dist/versions.js');
  const outputs = [
    ['angular', '\n     _\n / \\\\ : x\n\nAngular CLI: 22.1.6\nNode: 24.1.0', '22.1.6'],
    ['angular', 'Angular CLI       : 22.3.2\nNode.js : 24', '22.3.2'],
    ['ansible', 'ansible [core 2.22.1]\n  config file = None', '2.22.1'],
    ['ansible', 'ansible 2.9.6\n  config file = None', '2.9.6'],
    ['apache', 'Server version: Apache/2.4.58 (Ubuntu)\nServer built: x', '2.4.58'],
    ['aws', 'aws-cli/2.40.2 Python/3.14.11 Linux/6.12.76', '2.40.2'],
    ['bash', 'GNU bash, version 5.2.37(1)-release (x86_64-pc-linux-gnu)', '5.2.37'],
    ['bun', '1.4.2\n', '1.4.2'],
    ['cargo', 'cargo 1.90.0 (840b83a10 2025-07-30)', '1.90.0'],
    ['clang', 'Apple clang version 21.0.0 (clang-2100.5.3.3)\nTarget: arm64', '21.0.0'],
    ['clang', 'Alpine clang version 23.1.6\nTarget: aarch64', '23.1.6'],
    ['cmake', 'cmake version 4.3.4\n', '4.3.4'],
    ['composer', 'Composer version 2.11.3 2026-11-24 10:14:18', '2.11.3'],
    ['curl', 'curl 8.14.1 (x86_64) libcurl/8.14.1', '8.14.1'],
    ['deno', 'deno 2.9.10\n', '2.9.10'],
    ['docker', 'Docker version 29.5.3, build d1c06ef', '29.5.3'],
    ['dockerCompose', 'Docker Compose version v5.1.4\n', 'v5.1.4'],
    ['dockerCompose', 'docker-compose version 1.29.2, build 5becea4c\n', '1.29.2, build 5becea4c'],
    ['ffmpeg', 'ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers', '9.1'],
    ['fish', 'fish, version 4.0.2\r\n', '4.0.2'],
    ['gh', 'gh version 2.106.0 (2026-11-25)\nhttps://github.com', '2.106.0'],
    ['git', 'git version 2.54.0 (Apple Git-157)', '2.54.0'],
    ['git', 'git version 2.54.0.windows.1\r\n', '2.54.0.windows.1'],
    ['go', 'go version go1.25.1 linux/arm64', '1.25.1'],
    ['go', 'go version devel go1.28-a1b2c3d Tue Dec 1 2026 linux/arm64', '1.28-a1b2c3d'],
    ['gradle', 'Welcome to Gradle 9.1.0!\n\n------\nGradle 9.1.0\n------', '9.1.0'],
    ['grunt', 'grunt-cli v1.5.0\ngrunt v1.6.1', '1.5.0'],
    ['gulp', '[10:00:00] CLI version 3.9.1\n[10:00:00] Local version 3.9.1', '3.9.1'],
    ['gulp', 'CLI version: 3.1.0\nLocal version: Unknown', '3.1.0'],
    ['helm', 'v3.19.0+g3d8990f\n', '3.19.0'],
    ['herd', 'Herd 2.3.0\n', '2.3.0'],
    ['homebrew', 'Homebrew 7.0.21\n', '7.0.21'],
    ['java', 'openjdk version "21.0.13.1" 2026-11-17\nOpenJDK Runtime Environment', '21.0.13.1'],
    ['java', 'Picked up JAVA_TOOL_OPTIONS: -Dx=1\njava version "1.8.0_402"', '1.8.0_402'],
    ['kubectl', 'Client Version: v1.34.1\nKustomize Version: v5.7.1', '1.34.1'],
    ['kubectl', 'Client Version: version.Info{Major:"1", Minor:"27", GitVersion:"v1.27.3", GitCommit:"25b4e4"}', '1.27.3'],
    ['laravel', 'Laravel Installer 5.31.1\n', '5.31.1'],
    ['make', 'GNU Make 4.4.1\nBuilt for aarch64', '4.4.1'],
    ['mariadb', 'mariadb  Ver 15.1 Distrib 10.11.20-MariaDB, for osx10.23 (arm64) using  EditLine wrapper', '10.11.20'],
    ['mariadb', 'mariadb from 11.8.10-MariaDB, client 15.2 for Linux (aarch64) using readline 5.1', '11.8.10'],
    ['maven', 'Apache Maven 3.9.11 (3e54c93a)\nMaven home: x', '3.9.11'],
    ['mongodb', 'db version v8.0.13\nBuild Info: {', '8.0.13'],
    ['nginx', 'nginx version: nginx/1.24.0 (Ubuntu)\n', '1.24.0'],
    ['nginx', 'nginx version: openresty/1.27.1.2\n', '1.27.1.2'],
    ['node', 'v24.16.0\n', '24.16.0'],
    ['npm', '11.13.0\r\n', '11.13.0'],
    ['perl', '\nThis is perl 5, version 34, subversion 1 (v5.34.1) built for darwin\n(with 2 registered patches)', '5.34.1'],
    ['php', 'PHP 7.4.3-4ubuntu2.18 (cli) (built: x)', '7.4.3'],
    ['pip', 'pip 26.1.2 from /usr/lib/python3/site-packages/pip (python 3.13)', '26.1.2'],
    ['pip3', 'WARNING: something\npip 26.1.2 from /usr/lib/python3/site-packages/pip (python 3.13)', '26.1.2'],
    ['pm2', '7.1.4\n', '7.1.4'],
    ['pm2', '[PM2] Spawning PM2 daemon\n[PM2] PM2 Successfully daemonized\n7.1.4\n', '7.1.4'],
    ['pm2', '[PM2] Spawning PM2 daemon\n', undefined],
    ['pnpm', '11.29.0\n', '11.29.0'],
    ['podman', 'podman version 5.6.1\n', '5.6.1'],
    ['postfix', 'mail_version = 3.10.4\nmilter_macro_v = $mail_name $mail_version', '3.10.4'],
    ['python3', 'Python 3.13.13\n', '3.13.13'],
    ['python3', 'Python was not found; run without arguments to install from the Microsoft Store', undefined],
    ['rails', 'Rails 8.0.2\n', '8.0.2'],
    ['rails', 'Rails is not currently installed on this system. To get the latest version, simply type:', undefined],
    ['redis', 'Redis server v=8.2.1 sha=00000000:1 malloc=jemalloc-5.3.0', '8.2.1'],
    ['ruby', 'ruby 2.6.10p210 (2022-04-12 revision 67958)', '2.6.10p210'],
    ['rust', 'rustc 1.90.0-nightly (abc 2025-07-30)', '1.90.0-nightly'],
    ['sqlite3', '3.54.0 2026-11-01 abc (64-bit)', '3.54.0'],
    ['terraform', 'Terraform v1.14.0\non linux_arm64', '1.14.0'],
    ['tsc', 'Version 6.0.3\n', '6.0.3'],
    ['uv', 'uv 0.13.10 (Homebrew 2026-11-24 aarch64-apple-darwin)', '0.13.10'],
    ['valkey', 'Valkey server v=9.2.2 sha=00000000:1 malloc=libc bits=64', '9.2.2'],
    ['vi', 'VIM - Vi IMproved 9.1 (2024 Jan 02, compiled Nov 14)', 'VIM - Vi IMproved 9.1'],
    ['vim', 'NVIM v0.11.4\nLuaJIT 2.1.17', '0.11.4'],
    ['vue', '@vue/cli 5.0.8\n', '5.0.8'],
    ['yarn', '1.22.22\n', '1.22.22'],
    ['zsh', 'zsh 5.9 (arm64-apple-darwin25.0)', '5.9']
  ];
  for (const [key, output, version] of outputs) {
    assert.strictEqual(output.match(TOOLS.find((tool) => tool.key === key).version)?.[1], version, key);
  }
  assert.deepStrictEqual([...new Set(outputs.map(([key]) => key))], TOOLS.map((tool) => tool.key));
});

// loads dist modules with patched file reads, on a simulated linux
const runLinux = (files, blockDevices, code) => {
  const script = `
    Object.defineProperty(process, 'platform', { value: 'linux' });
    const fsp = require('node:fs/promises');
    const files = ${JSON.stringify(files)};
    fsp.readFile = async (f) => { if (files[f] === undefined) throw new Error('ENOENT'); return files[f]; };
    fsp.readdir = async () => ${JSON.stringify(blockDevices)};
    const dist = ${JSON.stringify(require('node:path').join(__dirname, '..', 'dist'))};
    (async () => { ${code} })();`;
  return JSON.parse(require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
};

test('pressure and compressed memory (linux)', () => {
  const code = `
    const { compressedMemory } = require(dist + '/linux/mem.js');
    const { readPressure } = require(dist + '/common/files.js');
    const meminfo = (files['/proc/meminfo'] || '').split('\\n');
    console.log(JSON.stringify([await compressedMemory(meminfo), await readPressure('memory'), await readPressure('cpu')]));`;
  const psi = 'some avg10=12.34 avg60=1.00 avg300=0.10 total=5\nfull avg10=99.00 avg60=0.00 avg300=0.00 total=0\n';
  const zram = { '/sys/block/zram0/mm_stat': '  4096000  1000000  1200000        0  1200000  0  0  0  0\n' };
  assert.deepStrictEqual(runLinux({ '/proc/meminfo': 'Zswap:  100 kB\nZswapped:  900 kB', '/proc/pressure/memory': psi, ...zram }, ['sda', 'zram0'], code), [100 * 1024 + 1200000, 12.34, null]);
  assert.deepStrictEqual(runLinux({ '/proc/meminfo': 'Zswap:  0 kB', '/proc/pressure/cpu': psi.replace('12.34', '0.00') }, ['sda'], code), [0, null, 0]);
  assert.deepStrictEqual(runLinux({}, ['sda'], code), [null, null, null]);
});

test('diskLayout wearPercent: NVMe only (linux)', () => {
  const disks = { blockdevices: ['nvme0n1', 'nvme1n1', 'sda'].map((name) => ({ name, type: 'disk', size: 1000, model: 'X' })) };
  const smart = [
    { smartctl: { argv: ['/dev/nvme0n1'] }, smart_status: { passed: true }, nvme_smart_health_information_log: { percentage_used: 0 } },
    { smartctl: { argv: ['/dev/nvme1n1'] }, smart_status: { passed: true }, nvme_smart_health_information_log: { percentage_used: 104 } },
    { smartctl: { argv: ['/dev/sda'] }, smart_status: { passed: true } }
  ];
  const code = `
    require('node:child_process').exec = (cmd, options, callback) => callback(null, {
      stdout: cmd.includes('lsblk') ? ${JSON.stringify(JSON.stringify(disks))} : ${JSON.stringify(smart.map((disk) => JSON.stringify(disk)).join(','))},
      stderr: ''
    });
    const { diskLayout } = require(dist + '/linux/disk-layout.js');
    console.log(JSON.stringify((await diskLayout()).map((disk) => disk.wearPercent)));`;
  assert.deepStrictEqual(runLinux({}, [], code), [0, 104, null]);
});

test('versions: tools run without network access and with the current PATH', async () => {
  if (process.platform === 'win32') {
    return;
  }
  const fs = require('node:fs');
  const { versions } = require('../dist');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'si-env-'));
  const path = process.env.PATH;
  try {
    fs.writeFileSync(`${dir}/yarn`, '#!/bin/sh\necho "corepack=$COREPACK_ENABLE_NETWORK,checkpoint=$CHECKPOINT_DISABLE"\n', { mode: 0o755 });
    process.env.PATH = `${dir}:${path}`;
    assert.deepStrictEqual(await versions('yarn'), { yarn: 'corepack=0,checkpoint=1' });
  } finally {
    process.env.PATH = path;
    fs.rmSync(dir, { recursive: true });
  }
});

test('applySmartData: status, temperature, wear', () => {
  const { applySmartData } = require('../dist/common/filesys.js');
  const apply = (smart) => {
    const disk = { smartStatus: 'Degraded', temperature: null, wearPercent: null };
    applySmartData(disk, smart);
    assert.strictEqual(disk.smartData, smart);
    return [disk.smartStatus, disk.temperature, disk.wearPercent];
  };
  assert.deepStrictEqual(apply({ smart_status: { passed: true }, temperature: { current: 38 }, nvme_smart_health_information_log: { percentage_used: 0 } }), ['Ok', 38, 0]);
  assert.deepStrictEqual(apply({ smart_status: { passed: false } }), ['Predicted Failure', null, null]);
  assert.deepStrictEqual(apply({}), ['Degraded', null, null]);
});

test('checkLinuxDCHPInterfaces: glob in the source directive, backslash is literal', async () => {
  const fs = require('node:fs');
  const { join } = require('node:path');
  const { checkLinuxDCHPInterfaces } = require('../dist/linux/network-interfaces.js');
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'si-nic-'));
  try {
    for (const name of ['a1.cfg', 'eth0.cfg', 'eth1xcfg']) {
      fs.writeFileSync(join(dir, name), `iface ${name.slice(0, -4)} inet dhcp\n`);
    }
    const nics = (glob) => checkLinuxDCHPInterfaces(join(dir, glob));
    assert.deepStrictEqual(await nics('*.cfg'), ['a1', 'eth0']);
    assert.deepStrictEqual(await nics('eth?.cfg'), ['eth0']);
    assert.deepStrictEqual(await nics('[b-e]*'), ['eth0', 'eth1']);
    assert.deepStrictEqual(await nics('a\\d*'), []);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('networkInterfaces: dns servers from resolvectl, scutil and resolv.conf', async () => {
  const { cleanDnsServers, readResolvConf } = require('../dist/common/network.js');
  assert.deepStrictEqual(cleanDnsServers(['1.1.1.1:53#name', '[fe80::1]:53%eth0', 'fe80::1%en0', '::1', '1.1.1.1', '', 'n/a']), ['1.1.1.1', 'fe80::1', '::1']);

  const { parseResolvectlDns } = require('../dist/linux/network-interfaces.js');
  assert.deepStrictEqual(parseResolvectlDns('Global: 9.9.9.9#dns.quad9.net\nLink 2 (eth0): 192.168.1.1 fe80::1%2\n               8.8.8.8\nLink 3 (docker0):\n'), {
    global: ['9.9.9.9'],
    links: { eth0: ['192.168.1.1', 'fe80::1', '8.8.8.8'], docker0: [] }
  });
  assert.deepStrictEqual(parseResolvectlDns('Global: 9.9.9.9\nLink 2 (eth0): 192.168.1.1\nDelegate corp: 10.0.0.53\n               10.0.0.54\n'), { global: ['9.9.9.9'], links: { eth0: ['192.168.1.1'] } });
  assert.deepStrictEqual(parseResolvectlDns(''), { global: [], links: {} });

  const { parseScutilDns } = require('../dist/darwin/network-interfaces.js');
  const scutil = `DNS configuration

resolver #1
  nameserver[0] : 192.168.3.1
  nameserver[1] : fe80::1%en0
  if_index : 15 (en0)
  flags    : Request A records

resolver #2
  domain   : local
  options  : mdns

resolver #3
  domain   : test
  nameserver[0] : 127.0.0.1

resolver #4
  nameserver[0] : 9.9.9.9

DNS configuration (for scoped queries)

resolver #1
  nameserver[0] : 192.168.3.1
  if_index : 15 (en0)
  flags    : Scoped, Request A records

resolver #2
  search domain[0] : corp.example
  nameserver[0] : 10.8.0.1
  if_index : 22 (utun4)

resolver #3
  search domain[0] : lan
  if_index : 16 (en1)
`;
  assert.deepStrictEqual(parseScutilDns(scutil), { global: ['9.9.9.9'], links: { en0: ['192.168.3.1', 'fe80::1'], utun4: ['10.8.0.1'] } });

  const fs = require('node:fs');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'si-dns-'));
  const file = require('node:path').join(dir, 'resolv.conf');
  try {
    fs.writeFileSync(file, '# nameserver 4.4.4.4\nsearch lan\nnameserver 1.1.1.1\nnameserver\t2606:4700::1111 # x\n');
    assert.deepStrictEqual(await readResolvConf(file), ['1.1.1.1', '2606:4700::1111']);
    assert.deepStrictEqual(await readResolvConf(`${file}.missing`), []);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('networkInterfaces (windows): dns servers by original name, without placeholders', () => {
  const script = `
    Object.defineProperty(process, 'platform', { value: 'win32' });
    require('node:os').networkInterfaces = () => ({ 'Ethernet [LAN]': [{ address: '10.0.0.5', netmask: '255.0.0.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:ff', internal: false }] });
    const cp = require('node:child_process');
    cp.exec = cp.execFile = (...args) => args.pop()(new Error('not found'), { stdout: '', stderr: '' });
    const dist = ${JSON.stringify(require('node:path').join(__dirname, '..', 'dist'))};
    require(dist + '/common/windows.js').ps.exec = async (cmd) =>
      cmd.includes('MSFT_DNSClientServerAddress')
        ? [{ InterfaceAlias: 'Ethernet [LAN]', Servers: '10.0.0.1' }, { InterfaceAlias: 'Ethernet [LAN]', Servers: 'fe80::1,fe80::1' }, { InterfaceAlias: 'Loopback', Servers: 'fec0:0:0:ffff::1,fec0:0:0:ffff::2' }]
        : cmd.includes('Win32_NetworkAdapter ')
          ? 'Name : Intel\\r\\nNetConnectionID : Ethernet [LAN]\\r\\nNetEnabled : True\\r\\nMACAddress : AA:BB:CC:DD:EE:FF\\r\\n#-#-#-#'
          : '';
    require(dist + '/windows/network-interfaces.js').networkInterfaces().then((r) => console.log(JSON.stringify(r.find((n) => n.ip4 === '10.0.0.5').dnsServers)));`;
  const out = require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(out), ['10.0.0.1', 'fe80::1']);
});

test('linux: process io and rebootRequired from files', () => {
  const run = (files) => {
    const script = `
      Object.defineProperty(process, 'platform', { value: 'linux' });
      const files = ${JSON.stringify(files)};
      const fsp = require('node:fs/promises');
      const read = async (file) => { if (files[file] === undefined) { throw new Error('EACCES'); } return files[file]; };
      fsp.readFile = fsp.access = read;
      fsp.readdir = async () => [];
      const cp = require('node:child_process');
      cp.exec = cp.execFile = (...args) => args.pop()(new Error('not found'), { stdout: '', stderr: '' });
      const dist = ${JSON.stringify(require('node:path').join(__dirname, '..', 'dist'))};
      Promise.all([require(dist + '/common/files.js').readProcIo([1, 2]), require(dist + '/linux/os-info.js').osInfo()])
        .then(([io, os]) => console.log(JSON.stringify([io, os.rebootRequired])));`;
    return JSON.parse(require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
  };
  const io = 'rchar: 1\nwchar: 2\nsyscr: 3\nsyscw: 4\nread_bytes: 4096\nwrite_bytes: 0\ncancelled_write_bytes: 7\n';
  const none = { ioRead: null, ioWrite: null };
  assert.deepStrictEqual(run({ '/proc/2/io': io }), [[none, { ioRead: 4096, ioWrite: 0 }], null]);
  assert.deepStrictEqual(run({ '/etc/kernel/postinst.d/update-notifier': '' }), [[none, none], false]);
  assert.deepStrictEqual(run({ '/etc/kernel/postinst.d/unattended-upgrades': '', '/var/run/reboot-required': '' }), [[none, none], true]);
});

test('osInfo (windows): rebootRequired from the registry', () => {
  const run = (keys) => {
    const script = `
      Object.defineProperty(process, 'platform', { value: 'win32' });
      const keys = ${JSON.stringify(keys)};
      require('node:child_process').execFile = (file, args, options, callback) => {
        const out = keys[args[1].split('\\\\').pop()];
        callback(out === undefined ? new Error('not found') : null, { stdout: out || '', stderr: '' });
      };
      const dist = ${JSON.stringify(require('node:path').join(__dirname, '..', 'dist'))};
      require(dist + '/windows/os-info.js').getRebootRequired().then((v) => console.log(JSON.stringify(v)));`;
    return JSON.parse(require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
  };
  const cbs = 'Component Based Servicing';
  const wu = 'Auto Update';
  const none = '\r\n    Version    REG_SZ    RebootPending\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\X\\Packages\r\n';
  assert.strictEqual(run({ [cbs]: none, [wu]: none }), false);
  assert.strictEqual(run({ [cbs]: `${none}HKEY_LOCAL_MACHINE\\SOFTWARE\\X\\RebootPending\r\n`, [wu]: none }), true);
  assert.strictEqual(run({ [cbs]: none, [wu]: 'HKEY_LOCAL_MACHINE\\SOFTWARE\\X\\RebootRequired\r\n' }), true);
  assert.strictEqual(run({ [cbs]: none }), false);
  assert.strictEqual(run({}), null);
});

test('versions (windows): ng, grunt, gulp, mvn, pm2, rails are not started, powershell version', () => {
  const fs = require('node:fs');
  const { join } = require('node:path');
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'si-wün-'));
  try {
    for (const [name, version] of [['@angular/cli', '22.3.2'], ['grunt-cli', '1.5.0'], ['gulp-cli', '3.1.0'], ['pm2', '7.1.4']]) {
      fs.mkdirSync(join(dir, 'npm', 'node_modules', name), { recursive: true });
      fs.writeFileSync(join(dir, 'npm', 'node_modules', name, 'package.json'), JSON.stringify({ version }));
    }
    fs.mkdirSync(join(dir, 'maven', 'bin'), { recursive: true });
    fs.mkdirSync(join(dir, 'maven', 'lib'));
    for (const file of ['npm/ng.cmd', 'npm/grunt.cmd', 'npm/gulp.cmd', 'npm/pm2.cmd', 'maven/bin/mvn.cmd']) {
      fs.writeFileSync(join(dir, file), '');
    }
    fs.writeFileSync(join(dir, 'maven', 'lib', 'maven-core-4.0.0-rc-4.jar'), '');
    const script = `
      Object.defineProperty(process, 'platform', { value: 'win32' });
      process.env.PATH = ${JSON.stringify(['.', '', join(dir, 'missing'), join(dir, 'npm'), join(dir, 'maven', 'bin')].join(require('node:path').delimiter))};
      const out = { 'gem list --norc --local --exact rails': 'rails (8.1.4.1, 7.2.0)\\r\\n' };
      const calls = [];
      require('node:child_process').exec = (cmd, options, callback) => {
        calls.push(cmd);
        callback(out[cmd] ? null : new Error('not found'), { stdout: out[cmd] || '', stderr: '' });
      };
      const dist = ${JSON.stringify(join(__dirname, '..', 'dist'))};
      require(dist + '/common/windows.js').ps.exec = async () => '\\r\\nName      Value\\r\\n----      -----\\r\\nPSVersion      5.1.26100.8875      \\r\\nPSEdition      Desktop\\r\\n';
      require(dist + '/versions.js').versions('angular grunt gulp maven pm2 rails powershell').then((v) => console.log(JSON.stringify([v, calls])));`;
    const [versions, started] = JSON.parse(require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
    assert.deepStrictEqual(versions, { angular: '22.3.2', grunt: '1.5.0', gulp: '3.1.0', maven: '4.0.0-rc-4', pm2: '7.1.4', rails: '8.1.4.1', powershell: '5.1.26100.8875' });
    assert.deepStrictEqual(started, ['gem list --norc --local --exact rails']);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('child_process is only used through common/exec (fixed cwd)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = path.join(__dirname, '..', 'src');
  const files = fs.readdirSync(src, { recursive: true }).filter((file) => file.endsWith('.ts') && /from 'node:child_process'|require\('(node:)?child_process'\)/.test(fs.readFileSync(path.join(src, file), 'utf8')));
  // windows.ts: spawns powershell with cwd: EXEC_CWD
  assert.deepStrictEqual(files.map((file) => file.replace(/\\/g, '/')).sort(), ['common/exec.ts', 'common/windows.ts']);
});

test('docker cpuPercent: read / preread interval and num_procs (windows)', async () => {
  // platform is fixed at module load - run in a child process as win32
  const dist = require('node:path').join(__dirname, '..', 'dist');
  const script = `
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const { DockerSocket } = require(${JSON.stringify(`${dist}/docker-socket.js`)});
    const stats = { read: '2026-12-21T10:00:01.000000000Z', preread: '2026-12-21T10:00:00.000000000Z', num_procs: 4, cpu_stats: { cpu_usage: { total_usage: 30000000 } }, precpu_stats: { cpu_usage: { total_usage: 10000000 } } };
    DockerSocket.prototype.getStats = async () => stats;
    DockerSocket.prototype.getInspect = async () => ({});
    const d = require(${JSON.stringify(`${dist}/docker.js`)});
    (async () => {
      const a = (await d.dockerContainerStats('abc123abc123'))[0].cpuPercent;
      stats.num_procs = 0;
      const b = (await d.dockerContainerStats('abc123abc123'))[0].cpuPercent;
      console.log(JSON.stringify([a, b]));
    })();`;
  const out = require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(out), [50, 0]);
});

test('audio status (windows): same values as version 5', () => {
  const { audioWindowsStatus } = require('../dist/common/mappings.js');
  assert.deepStrictEqual([1, 2, '3', 4, 5, undefined].map(audioWindowsStatus), ['other', 'unknown', 'enabled', 'disabled', 'not applicable', '']);
});

test('processes: line break in a process name (BusyBox ps)', () => {
  const { parseProcesses2 } = require('../dist/linux/processes.js');
  const run = (name) =>
    parseProcesses2(['    1     0 1640  900     0  2d04   S    ?      root     init', ...`  181     7 1640  900     0  0:02   S    ?      node     ${name}`.split('\n'), '  190     7 1640  900     0  0:00   R    ?      node     ps', '']).map((p) => [p.pid, p.command]);
  assert.deepStrictEqual(run('worker'), [[1, 'init'], [181, 'worker'], [190, 'ps']]);
  assert.deepStrictEqual(run('a\nb'), [[1, 'init'], [181, 'a'], [190, 'ps']]);
  assert.deepStrictEqual(run('x\n1 0 1 1 0 9 R'), [[1, 'init'], [181, 'x'], [190, 'ps']]);
  assert.deepStrictEqual(run(''), [[1, 'init'], [181, ''], [190, 'ps']]);
});

test('processes: short memory values and state with flags (BusyBox ps)', () => {
  const { parseProcesses2 } = require('../dist/linux/processes.js');
  const [big, nice] = parseProcesses2(['    9     1 1.0g 333m     0  0:03   S    ?      root     big', '    8     1 1688  712     5  0:03   SN   ?      root     sleep']);
  assert.deepStrictEqual([big.memVsz, big.memRss, big.state], [1048576, 340992, 'sleeping']);
  assert.strictEqual(big.mem, parseFloat(((340992 * 1024 * 100) / require('node:os').totalmem()).toFixed(1)));
  assert.deepStrictEqual([nice.memVsz, nice.memRss, nice.state, nice.nice], [1688, 712, 'sleeping', 5]);
});

test('users: empty line in who output (macOS, bsd)', () => {
  const { parseUsersDarwin } = require('../dist/common/darwin.js');
  assert.deepStrictEqual(parseUsersDarwin('\n---\n'), []);
});

test('memLayout type: null if unknown', () => {
  const { memType } = require('../dist/common/mappings.js');
  assert.deepStrictEqual(['DDR5', 'Unknown', '', undefined].map((v) => memType(v)), ['DDR5', null, null, null]);
});

test('dmidecode sizes: decimal and binary (>= 3.7) unit names', () => {
  const sizes = ['512 bytes', '512 kB', '512 KB', '512 KiB', '16384 MB', '512 MiB', '32 GB', '32 GiB', '2 TB', '2 TiB', 'No Module Installed', 'Unknown', ''];
  assert.deepStrictEqual(sizes.map(parse.parseDmiSize), [512, 2 ** 19, 2 ** 19, 2 ** 19, 2 ** 34, 2 ** 29, 2 ** 35, 2 ** 35, 2 ** 41, 2 ** 41, 0, 0, 0]);
});

test('memLayout, baseboard, bios, cpuCache: dmidecode 3.7 output', async () => {
  const mem = 'Physical Memory Array\n\tMaximum Capacity: 2 TiB\n\tNumber Of Devices: 2\n\nMemory Device\n\tSize: 32 GiB\n\tType: DDR5\n\nMemory Device\n\tSize: No Module Installed\n';
  const orig = exec.exec;
  exec.exec = async () => ({ stdout: mem, stderr: '' });
  try {
    const layout = await require('../dist/linux/mem-layout.js').memLayout();
    assert.deepStrictEqual(layout.map((m) => [m.size, m.type]), [[2 ** 35, 'DDR5'], [0, 'Empty']]);
  } finally {
    exec.exec = orig;
  }
  const board = await withExecSave([['-t memory', mem]], require('../dist/linux/baseboard.js').baseboard);
  assert.strictEqual(board.memMax, 2 ** 41);
  const revision = async (stdout) => (await withExecSave([['-t bios', stdout]], require('../dist/linux/bios.js').bios)).revision;
  assert.strictEqual(await revision('\tVendor: X\n\tPlatform Firmware Revision: 5.17\n\tEmbedded Controller Firmware Revision: 1.2\n'), '5.17');
  assert.strictEqual(await revision('\tVendor: X\n\tBIOS Revision: 5.17\n\tFirmware Revision: 1.2\n'), '5.17');
  const cache = await withExecSave([['-t 7', 'Cache Information\n\tSocket Designation: L2 Cache\n\tInstalled Size: 512 KiB\n']], require('../dist/bsd/cpu-cache.js').cpuCache);
  assert.strictEqual(cache.l2, 2 ** 19);
});

// mocked exec, execSave and readSysfs
const withLinuxHost = async (outputs, sysfs, fn) => {
  const files = require('../dist/common/files.js');
  const orig = { exec: exec.exec, readSysfs: files.readSysfs, readSysfsMany: files.readSysfsMany };
  exec.exec = async (cmd) => ({ stdout: (outputs.find(([match]) => cmd.includes(match)) || ['', ''])[1], stderr: '' });
  files.readSysfs = async (file) => sysfs[file.split('/').pop()] || '';
  files.readSysfsMany = async (dir, names) => names.map((name) => `${name}: ${sysfs[name] || ''}`);
  try {
    return await withExecSave(outputs, fn);
  } finally {
    exec.exec = orig.exec;
    Object.assign(files, { readSysfs: orig.readSysfs, readSysfsMany: orig.readSysfsMany });
  }
};

test('memLayout: ecc from dmidecode widths, placeholders (linux)', async () => {
  const { memLayout } = require('../dist/linux/mem-layout.js');
  const device = (total) => `Memory Device\n\tTotal Width: ${total} bits\n\tData Width: 64 bits\n\tSize: 32 GB\n\tForm Factor: Unknown\n\tManufacturer: Not Specified\n\tSerial Number: Not Specified\n\tPart Number: Not Specified\n\tType: DDR5\n`;
  const orig = exec.exec;
  // apply the grep of the command, it must not drop needed lines
  exec.exec = async (cmd) => {
    const filter = new RegExp(cmd.match(/grep -iE "([^"]+)"/)[1], 'i');
    return { stdout: `${device(72)}${device(64)}`.split('\n').filter((line) => filter.test(line)).join('\n'), stderr: '' };
  };
  try {
    const layout = await memLayout();
    assert.deepStrictEqual(layout.map((m) => m.ecc), [true, false]);
    assert.deepStrictEqual([layout[0].formFactor, layout[0].manufacturer, layout[0].serialNum, layout[0].partNum], ['', '', '', '']);
  } finally {
    exec.exec = orig;
  }
});

test('memLayout, baseboard: udev data without root', async () => {
  const { memLayout } = require('../dist/linux/mem-layout.js');
  const { baseboard } = require('../dist/linux/baseboard.js');
  const device = (i, voltage) =>
    ['TOTAL_WIDTH=16', 'DATA_WIDTH=16', 'SIZE=4294967296', 'FORM_FACTOR=Row Of Chips', `LOCATOR=Controller0-Channel${i}`, `BANK_LOCATOR=BANK ${i}`, 'TYPE=LPDDR5', 'TYPE_DETAIL=Synchronous', 'SPEED_MTS=6400', 'MANUFACTURER=Samsung', 'SERIAL_NUMBER=1234', 'CONFIGURED_SPEED_MTS=6000', `CONFIGURED_VOLTAGE=${voltage}`, 'VOLATILE_SIZE=4294967296']
      .map((line) => `MEMORY_DEVICE_${i}_${line}`)
      .join('\n');
  const udev = `ID_VENDOR=X\nMEMORY_ARRAY_MAX_CAPACITY=34359738368\n${device(0, '0.5')}\n${device(1, '1')}\nMEMORY_DEVICE_2_PRESENT=0\nMEMORY_DEVICE_2_BANK_LOCATOR=BANK 2\nMEMORY_ARRAY_NUM_DEVICES=3\n`;
  const layout = await withLinuxHost([['udevadm', udev]], {}, memLayout);
  assert.deepStrictEqual(
    layout.map((m) => [m.size, m.bank, m.type, m.ecc, m.clockSpeed, m.formFactor, m.manufacturer, m.serialNum, m.voltageConfigured]),
    [
      [2 ** 32, 'BANK 0', 'LPDDR5', false, 6000, 'Row Of Chips', 'Samsung Electronics Inc.', '1234', 0.5],
      [2 ** 32, 'BANK 1', 'LPDDR5', false, 6000, 'Row Of Chips', 'Samsung Electronics Inc.', '1234', null],
      [0, 'BANK 2', 'Empty', null, 0, '', '', '', null]
    ]
  );
  const board = await withLinuxHost([['udevadm', udev]], {}, baseboard);
  assert.deepStrictEqual([board.memMax, board.memSlots], [2 ** 35, 3]);
  // dmidecode wins, neither of them: total memory
  const dmi = await withLinuxHost([['dmidecode', 'Memory Device\n\tSize: 32 GB\n'], ['udevadm', udev]], {}, memLayout);
  assert.deepStrictEqual(dmi.map((m) => m.size), [2 ** 35]);
  assert.deepStrictEqual((await withLinuxHost([], {}, memLayout)).map((m) => m.size), [require('node:os').totalmem()]);
  const none = await withLinuxHost([], {}, baseboard);
  assert.deepStrictEqual([none.memMax, none.memSlots], [null, null]);
});

test('bios: date is mm/dd/yyyy, revision without root', async () => {
  const { bios } = require('../dist/linux/bios.js');
  const user = await withLinuxHost([], { bios_date: '06/13/2023', bios_release: '5.27', bios_vendor: 'X' }, bios);
  assert.deepStrictEqual([user.releaseDate, user.revision], ['2023-06-13', '5.27']);
  const root = await withLinuxHost([['dmidecode', '\tVendor: X\n\tRelease Date: 06/05/2023\n\tBIOS Revision: 5.13\n']], { bios_release: '5.27' }, bios);
  assert.deepStrictEqual([root.releaseDate, root.revision], ['2023-06-05', '5.13']);
});

test('users: uid instead of name in who (uutils)', async () => {
  const { users } = require('../dist/linux/users.js');
  const w = 'USER     TTY      VON              LOGIN@   IDLE   JCPU   PCPU  WHAT\nsebastia tty2     -                10:26    1:31 m  0.02 s   ?    /usr/bin/gnome-session\n';
  const who = '1000     seat0        2026-12-30 10:26\n1000     tty2         2026-12-30 10:26\n---\n';
  const run = (passwd) => withLinuxHost([['who --ips', `---\n${w}`], ['who;', who + w], ['getent passwd 1000', passwd]], {}, users);
  assert.deepStrictEqual(await run('sebastian:x:1000:1000:S:/home/sebastian:/bin/bash\n'), [
    { user: 'sebastian', tty: 'tty2', date: '2026-12-30', time: '10:26', ip: '', command: '/usr/bin/gnome-session' }
  ]);
  assert.strictEqual((await run(''))[0].user, '1000');
});

test('cpu: generation prefix in brand, base frequency', async () => {
  const { cpuBrandManufacturer } = require('../dist/common/mappings.js');
  assert.deepStrictEqual(cpuBrandManufacturer('13th Gen Intel(R) Core(TM) i5-1340P'), { brand: 'Core™ i5-1340P', manufacturer: 'Intel' });
  assert.strictEqual(cpuBrandManufacturer('Intel(R) Core(TM) i7-9750H CPU').brand, 'Core™ i7-9750H');
  const { cpu } = require('../dist/linux/cpu.js');
  const { speed, brand } = await withLinuxHost([['lscpu', 'Model name: 13th Gen Intel(R) Core(TM) i5-1340P\n']], { base_frequency: '1900000' }, cpu);
  assert.deepStrictEqual([speed, brand], [1.9, 'Core™ i5-1340P']);
});

test('wifiNetworks: flags independent of the system language', async () => {
  const { wifiNetworks } = require('../dist/linux/wifi-networks.js');
  const nmcli = (none) => `ACTIVE:no\nSSID:x\nBSSID:AA:BB:CC:00:00:01\nMODE:Infra\nCHAN:1\nFREQ:2412 MHz\nSIGNAL:85\nSECURITY:WPA2\nWPA-FLAGS:(${none})\nRSN-FLAGS:pair_ccmp group_ccmp psk\n`;
  const [network] = await withLinuxHost([['LC_ALL=C.UTF-8 nmcli', nmcli('none')], ['nmcli', nmcli('keine')]], {}, wifiNetworks);
  assert.deepStrictEqual([network.wpaFlags, network.rsnFlags], [[], ['pair_ccmp', 'group_ccmp', 'psk']]);
});

test('gpu: model without trailing space (linux)', async () => {
  const { gpu } = require('../dist/linux/gpu.js');
  const lspci = '00:02.0 VGA compatible controller: Intel Corporation Raptor Lake-P [Iris Xe Graphics] (rev 04) (prog-if 00 [VGA controller])\n';
  const [controller] = await withLinuxHost([['lspci', lspci]], {}, gpu);
  assert.deepStrictEqual([controller.vendor, controller.model], ['Intel Corporation', 'Raptor Lake-P [Iris Xe Graphics]']);
});

test('fans: no pwm for on / off ACPI fans', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'si-fans-'));
  [['Fan', 0, 1], ['pwm-fan', 2, 4], ['gpio-fan', 1, 1]].forEach(([type, cur, max], i) => {
    const node = path.join(dir, `cooling_device${i}`);
    fs.mkdirSync(node);
    fs.writeFileSync(path.join(node, 'type'), type);
    fs.writeFileSync(path.join(node, 'cur_state'), `${cur}`);
    fs.writeFileSync(path.join(node, 'max_state'), `${max}`);
  });
  try {
    const fans = await require('../dist/linux/fans.js').fans(path.join(dir, 'none'), dir);
    assert.deepStrictEqual(Object.fromEntries(fans.map((f) => [f.source, f.pwm])), { Fan: null, 'pwm-fan': 50, 'gpio-fan': 100 });
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('networkStats operstate: unknown for a missing interface', async () => {
  assert.strictEqual((await si.networkStats('nosuchif0'))[0].operstate, 'unknown');
});

test('wifiInterfaces: iface as documented', async () => {
  for (const w of await si.wifiInterfaces()) assert.strictEqual(w.iface, w.networkInterface);
});

test('keyboard: wireless Logitech mouse is not a keyboard (linux)', async () => {
  const fsp = require('node:fs/promises');
  const { keyboard } = require('../dist/linux/keyboard.js');
  const { mouse } = require('../dist/linux/mouse.js');
  const device = (vendor, product, name, handlers, ev, key) =>
    `I: Bus=0003 Vendor=${vendor} Product=${product} Version=0111\nN: Name="${name}"\nU: Uniq=\nH: Handlers=${handlers}\nB: PROP=0\nB: EV=${ev}\nB: KEY=${key}\n`;
  const g305 = '3f00733fff 0 0 483ffff17aff32d bfd4444600000000 ffff0001 130ff38b17d007 ffff7bfad9415fff ffbeffdfffefffff fffffffffffffffe';
  // same bitmap as printed for 32 bit
  const to32 = (key) => key.split(' ').map((w) => w.padStart(16, '0')).flatMap((w) => [w.slice(0, 8), w.slice(8)]).map((w) => w.replace(/^0+(?=.)/, '')).join(' ');
  const withWakeup = g305.replace('ffff7bfad9415fff', 'ffff7bfad941dfff');
  for (const conv of [(key) => key, to32]) {
    const stdout = [
      device('04f2', '0402', 'Chicony USB Keyboard', 'sysrq kbd event3 leds', '120013', conv('1000000000007 ff9f207ac14057ff febeffdfffefffff fffffffffffffffe')),
      device('046d', '4074', 'Logitech G305', 'sysrq kbd mouse0 event6 leds', '12001f', conv(g305)),
      device('046d', '404d', 'Logitech Touchpad Keyboard', 'sysrq kbd mouse1 event7 leds', '12001f', conv(withWakeup))
    ].join('\n');
    const orig = fsp.readFile;
    fsp.readFile = async () => stdout;
    try {
      assert.deepStrictEqual((await keyboard()).map((k) => k.name), ['Chicony USB Keyboard', 'Logitech Touchpad Keyboard']);
      assert.deepStrictEqual((await mouse()).map((m) => m.name), ['Logitech G305', 'Logitech Touchpad Keyboard']);
      assert.deepStrictEqual((await keyboard()).map((k) => [k.vendor, k.vendorId]), [['Chicony', '04f2'], ['Logitech', '046d']]);
    } finally {
      fsp.readFile = orig;
    }
  }
});

test('keyboard, mouse, camera: vendor name and ID', async () => {
  const { bluetoothVendors, parseBluetoothVendor, usbVendor } = require('../dist/common/mappings.js');
  const { hidVendor } = require('../dist/common/windows.js');
  const { darwinVendorId } = require('../dist/common/darwin.js');
  assert.deepStrictEqual(['046d', '046D', '258a', ''].map(usbVendor), ['Logitech', 'Logitech', '', '']);
  // same number, other company in the Bluetooth SIG list
  assert.deepStrictEqual(['0x046D', '0x004C', '046a', ''].map(parseBluetoothVendor), ['Logitech', 'Apple, Inc.', 'Cherry', '']);
  const hid = (id, manufacturer) => Object.values(hidVendor(id, manufacturer));
  assert.deepStrictEqual(hid('HID\\VID_258A&PID_0001\\7&1', 'Microsoft'), ['', '258a']);
  assert.deepStrictEqual(hid('ACPI\\PNP0F13\\4&1&0', 'Microsoft'), ['Microsoft', '']);
  assert.deepStrictEqual(hid('HID\\{00001124-0000-1000-8000-00805F9B34FB}_VID&0002046D_PID&B342\\8&1'), ['Logitech', '046d']);
  assert.deepStrictEqual(hid('HID\\{00001812-0000-1000-8000-00805F9B34FB}_DEV_VID&02046D_PID&B023\\9&1'), ['Logitech', '046d']);
  assert.deepStrictEqual(hid('HID\\{00001124-0000-1000-8000-00805F9B34FB}_VID&0001046D_PID&0001\\8&1'), [bluetoothVendors[0x46d], '046d']);
  assert.deepStrictEqual(hid('HID\\{00001812-0000-1000-8000-00805F9B34FB}_DEV_VID&01004C_PID&0269\\9&1'), [bluetoothVendors[0x4c], '004c']);
  assert.deepStrictEqual(['0x046d  (Logitech Inc.)', '0x05AC', 'apple_vendor_id', '0', undefined].map(darwinVendorId), ['046d', '05ac', '05ac', '', '']);
});

test('system, keyboard, mouse, memLayout: placeholders and driver values (windows)', async () => {
  const windows = require('../dist/common/windows.js');
  const HID = 'Erweitert (101 oder 102 Tasten)';
  const memory = { DataWidth: 16, TotalWidth: 16, Capacity: 4294967296, BankLabel: 'BANK 0', SMBIOSMemoryType: 35, ConfiguredClockSpeed: 6000, Manufacturer: 'Samsung', Tag: 'Physical Memory 0' };
  const outputs = [
    ['Win32_ComputerSystemProduct', ['Name              : LattePanda Sigma', 'Vendor            : LattePanda', 'Version           : Default string', 'IdentifyingNumber : Default string', 'UUID              : 03000200-0400-0500-0006-000700080009'].join('\r\n')],
    ['MS_Systeminformation', 'systemsku : Default string\r\n'],
    ['Win32_Keyboard', ['HID\\CONVERTEDDEVICE&COL01\\5&22B9CC3E&0&0000', 'HID\\INTC816&COL01\\3&3AA90496&0&0000', 'HID\\GDIX1001&COL03\\5&349BFAFC&0&0002', 'HID\\MSHW0263&COL01\\4&1&0&0000', 'USB\\VID_04F2&PID_0402&MI_00\\6&29EDF78&0&0000'].map((PNPDeviceID) => ({ Name: HID, PNPDeviceID }))],
    ['Win32_PointingDevice', [{ Name: 'HID-konforme Maus', Manufacturer: 'Microsoft', PNPDeviceID: 'HID\\VID_046D&PID_C53F&MI_01&COL01\\7&18B9CD1D&0&0000', PointingType: 2 }, { Name: 'PS/2', Manufacturer: 'Microsoft', PNPDeviceID: 'ACPI\\PNP0F13\\4&1&0', PointingType: 2 }]],
    ['Win32_PnPEntity', [{ Name: 'Integrated Webcam', Manufacturer: 'Microsoft', DeviceID: 'USB\\VID_0C45&PID_6A09&MI_00\\6&1&0&0000' }]],
    ['Win32_PhysicalMemory', [{ ...memory, FormFactor: 0, ConfiguredVoltage: 500, MinVoltage: 0, MaxVoltage: null }, { ...memory, FormFactor: 12, ConfiguredClockSpeed: 0 }]]
  ];
  const mock = async (cmd) => (outputs.find(([match]) => cmd.includes(match)) || ['', ''])[1];
  const orig = { psStatic: windows.psStatic, exec: windows.ps.exec };
  windows.psStatic = windows.ps.exec = mock;
  try {
    const s = await require('../dist/windows/system.js').system();
    assert.deepStrictEqual([s.manufacturer, s.model, s.version, s.serial, s.sku, s.virtual], ['LattePanda', 'LattePanda Sigma', '', '-', '-', false]);
    const keyboards = await require('../dist/windows/keyboard.js').keyboard();
    assert.deepStrictEqual(keyboards.map((k) => [k.vendor, k.model]), [['', ''], ['Chicony', '0402']]);
    const mice = await require('../dist/windows/mouse.js').mouse();
    assert.deepStrictEqual(mice.map((m) => [m.vendor, m.vendorId, m.model]), [['Logitech', '046d', 'c53f'], ['Microsoft', '', '']]);
    const [camera] = await require('../dist/windows/camera.js').camera();
    assert.deepStrictEqual([camera.vendor, camera.vendorId, camera.model, camera.connection], ['Microdia', '0c45', '6a09', 'usb']);
    const layout = await require('../dist/windows/mem-layout.js').memLayout();
    assert.deepStrictEqual(layout.map((m) => m.clockSpeed), [6000, null]);
    assert.deepStrictEqual(layout.map((m) => [m.formFactor, m.voltageConfigured, m.voltageMin, m.voltageMax]), [['', 0.5, null, null], ['SODIMM', null, null, null]]);
  } finally {
    windows.psStatic = orig.psStatic;
    windows.ps.exec = orig.exec;
  }
});

test('cleanDefaults: manufacturer placeholders', () => {
  const { cleanDefaults } = require('../dist/common/parse.js');
  assert.deepStrictEqual(['Not Specified', 'Default string', 'To Be Filled By O.E.M.', 'X1'].map(cleanDefaults), ['', '', '', 'X1']);
});

test('Bluetooth and USB device IDs (windows)', () => {
  const { hidConnection, hidId } = require('../dist/common/windows.js');
  const ids = [
    'HID\\VID_046D&PID_C53F&MI_01&COL01\\7&18B9CD1D&0&0000',
    'HID\\{00001124-0000-1000-8000-00805F9B34FB}_VID&0002046D_PID&B342&COL01\\8&1&0&0000',
    'HID\\{00001812-0000-1000-8000-00805F9B34FB}_DEV_VID&02046D_PID&B023_REV&0014_C0FFEE001122&COL01\\8&1&0&0000',
    'ACPI\\PNP0F13\\4&1&0'
  ];
  assert.deepStrictEqual(ids.map((id) => [hidId(id, 'VID'), hidId(id, 'PID'), hidConnection(id)]), [['046d', 'c53f', 'usb'], ['046d', 'b342', 'bluetooth'], ['046d', 'b023', 'bluetooth'], ['', '', 'internal']]);
});

test('platformSecurity: TPM from the registry without admin rights (windows)', () => {
  const { parseWindowsPlatformSecurity } = require('../dist/windows/platform-security.js');
  const r = parseWindowsPlatformSecurity({ sb: 0, fw: 2, cap: null, db: null, tpm: null, dev: ['ACPI\\MSFT0101\\1 ACPI\\VEN_MSFT&DEV_0101 ACPI\\MSFT0101 *MSFT0101'], dg: null });
  assert.deepStrictEqual([r.securityChip.type, r.securityChip.specVersion, r.secureBoot.enabled], ['tpm', '2.0', false]);
});

test('serialPorts type: null if unknown (windows)', () => {
  const { parseSerialPorts } = require('../dist/windows/serial-ports.js');
  const ports = parseSerialPorts([
    { Name: 'USB Serial (COM3)', DeviceID: 'USB\\VID_1A86&PID_7523\\5&1' },
    { Name: 'Port (COM4)', DeviceID: 'FOO\\1' }
  ]);
  assert.deepStrictEqual(ports.map((p) => p.type), ['usb', null]);
});

test('plistParser: empty values, data, date', () => {
  const { plistParser } = require('../dist/common/darwin.js');
  const parse = (value) => plistParser(`<plist version="1.0">\n<array>\n<dict>\n<key>a</key>\n<string>x</string>\n<key>b</key>\n${value}\n<key>c</key>\n<string>z</string>\n</dict>\n</array>\n</plist>`, false);
  const cases = [
    ['<string></string>', ''],
    ['<string/>', ''],
    ['<dict/>', {}],
    ['<dict></dict>', {}],
    ['<array/>', []],
    ['<array>\n</array>', []],
    ['<data>QUJD</data>', 'QUJD'],
    ['<date>2026-12-31T08:00:00Z</date>', '2026-12-31T08:00:00Z'],
    ['<array><string>x</string><string></string><dict></dict><string>y</string></array>', ['x', '', {}, 'y']],
    ['<dict><key>q</key><dict></dict><key>r</key><integer>1</integer></dict>', { q: {}, r: 1 }]
  ];
  for (const [value, expected] of cases) {
    assert.deepStrictEqual(parse(value), [{ a: 'x', b: expected, c: 'z' }], value);
  }
});

test('usb: nested values, blanks, removable (macOS)', () => {
  const { parseUsb } = require('../dist/darwin/usb.js');
  const node = (indent, name, props) => `${indent}+-o ${name}  <class IOUSBHostDevice, id 0x1, registered>\n${indent}  | {\n${props.map((prop) => `${indent}  |   ${prop}\n`).join('')}${indent}  | }\n${indent}  | \n`;
  const devices = parseUsb(
    '+-o Root  <class IORegistryEntry, id 0x100000100, retain 45>\n  | {\n  |   "IOKitBuildVersion" = "Darwin"\n  | }\n' +
      node('  ', 'Root Hub@14000000', ['"USB Product Name" = "Root Hub"', '"Built-In" = Yes', '"non-removable" = "yes"', '"USB Address" = 1']) +
      node('  | ', ' SanDisk 3.2Gen1@02220000', ['"USB Address" = 3', '"non-removable" = "no"', '"kUSBSerialNumberString" = "a=b"', '"kUSBProductString" = " SanDisk 3.2Gen1"', '"kUSBVendorString" = " USB"']) +
      node('  | ', 'USB 2.0 BILLBOARD@02112000', ['"kUSBProductString" = "USB 2.0 BILLBOARD     "', '"Modes" = ("DisplayPort")', '"Entitlement" = {"Name"="com.apple.usb","AllowUnlocked"=Yes}', '"Signature" = <>', '"USB Address" = 7'])
  );
  assert.deepStrictEqual(devices.map((d) => [d.id, d.name, d.vendor, d.type, d.removable, d.serialNumber]), [
    [1, 'Root Hub', null, 'Hub', false, null],
    [3, 'SanDisk 3.2Gen1', 'USB', 'Storage', true, 'a=b'],
    [7, 'USB 2.0 BILLBOARD', null, '', true, null]
  ]);
});

test('smartStatus: system_profiler and diskutil values (macOS)', () => {
  const { smartStatus } = require('../dist/darwin/disk-layout.js');
  assert.deepStrictEqual(['Verified', 'Failing', 'Not Supported', undefined].map(smartStatus), ['Ok', 'Predicted Failure', 'not supported', 'unknown']);
});

const DISKUTIL = [
  ['disk0', 'APPLE SSD AP4096Z', 'Apple Fabric', 'Verified', '4.0 TB (4002222325760 Bytes)', 'Yes'],
  ['disk4', 'SanDisk 3.2Gen1', 'USB', 'Not Supported', '30.8 GB (30765219840 Bytes)', 'Info not available'],
  ['disk5', 'SanDisk 3.2Gen1', 'USB', 'Not Supported', '30.8 GB (30765219840 Bytes)', 'Info not available'],
  ['disk6', 'External SSD', 'PCI-Express', 'Verified', '1.0 TB (1000204886016 Bytes)', 'Yes']
]
  .map(
    ([id, name, protocol, smart, size, ssd]) =>
      `   Device Identifier:         ${id}\n   Device Node:               /dev/${id}\n   Whole:                     Yes\n   Device / Media Name:       ${name}\n\n   Protocol:                  ${protocol}\n   SMART Status:              ${smart}\n\n   Disk Size:                 ${size} (exactly 1 512-Byte-Units)\n\n   Solid State:               ${ssd}\n`
  )
  .join('\n');

// ioreg -r -c IOUSBHostDevice: hub with two equal sticks, the second one without serial number
const IOREG_USB_DISKS = `+-o USB3.0 Hub@02200000  <class IOUSBHostDevice, id 0x1, registered>
  | | +-o  SanDisk 3.2Gen1@02220000  <class IOUSBHostDevice, id 0x2, registered>
  | |   |   "kUSBSerialNumberString" = "SERIAL1"
  | |   |   |   "kUSBSerialNumberString" = "SERIAL1"
  | |   |                 |   "BSD Name" = "disk4"
  | |   |                     |   "BSD Name" = "disk4s1"
  |   +-o  SanDisk 3.2Gen1@02240000  <class IOUSBHostDevice, id 0x3, registered>
  |     |                 |   "BSD Name" = "disk5"
`;

test('diskLayout, keyboard, mouse: USB devices with and without hub (macOS 26 and newer)', async () => {
  const exec = require('../dist/common/exec.js');
  const toPlist = (v) =>
    Array.isArray(v) ? `<array>${v.map(toPlist).join('')}</array>` : typeof v === 'object' ? `<dict>${Object.entries(v).map(([k, val]) => `<key>${k}</key>${toPlist(val)}`).join('')}</dict>` : typeof v === 'number' ? `<integer>${v}</integer>` : `<string>${v}</string>`;
  const usb = (_name, vendor, vendorId, productId) => ({ _name, USBDeviceKeyProductID: productId, USBDeviceKeySerialNumber: 'S1', USBDeviceKeyVendorID: vendorId, ...(vendor && { USBDeviceKeyVendorName: vendor }) });
  const data = [
    {
      _dataType: 'SPSerialATADataType',
      _items: [
        {
          _name: 'Intel 10 Series Chipset',
          _items: [
            { _name: 'HL-DT-ST DVDRW GS23N' },
            { _name: 'WDC WD10', bsd_name: 'disk7', size_in_bytes: 1000204886016, spsata_medium_type: 'Rotational', smart_status: 'Failing' },
            { _name: 'Samsung SSD 860', bsd_name: 'disk8', size_in_bytes: 500107862016, spsata_medium_type: 'Solid State', spsata_physical_interconnect: 'SATA', smart_status: 'Verified' }
          ]
        }
      ]
    },
    { _dataType: 'SPNVMeDataType', _items: [{ _name: 'Apple SSD Controller', _items: [{ _name: 'APPLE SSD AP4096Z', bsd_name: 'disk0', size_in_bytes: 4002222325760, smart_status: 'Verified' }] }] },
    {
      _dataType: 'SPUSBHostDataType',
      _items: [
        { _name: 'USB 4.0 Bus' },
        { _name: 'USB 3.1 Bus', _items: [usb('Mass Storage Device', 'JetFlash', '0x8564', '0x1000'), { ...usb('Chicony USB Keyboard', '', '0x04f2', '0x0402'), USBDeviceKeySerialNumber: 'Not Provided' }] },
        { _name: 'USB 3.1 Bus', _items: [{ ...usb('USB2.0 Hub', 'VIA Labs, Inc.', '0x2109', '0x2813'), _items: [{ ...usb('USB 2.0 Hub', '', '0x1a40', '0x0101'), _items: [usb('USB Optical Mouse', 'Logitech', '0x046d', '0xc077')] }] }] }
      ]
    }
  ];
  const profiler = `<?xml version="1.0"?><plist version="1.0">${toPlist(data)}</plist>`;
  const orig = { exec: exec.exec, execSave: exec.execSave };
  exec.exec = async (cmd) => ({ stdout: cmd.includes('system_profiler') ? profiler : '' });
  exec.execSave = async (cmd) => ({ stdout: cmd.includes('diskutil list physical') ? DISKUTIL : cmd.startsWith('ioreg') ? IOREG_USB_DISKS : cmd.includes('smartctl') ? ',,,,,' : '' });
  try {
    const disks = await require('../dist/darwin/disk-layout.js').diskLayout();
    assert.deepStrictEqual(disks.map((d) => [d.device, d.type, d.name, d.vendor, d.size, d.interfaceType, d.smartStatus, d.serialNum]), [
      ['disk7', 'HD', 'WDC WD10', 'Western Digital', 1000204886016, 'SATA', 'Predicted Failure', ''],
      ['disk8', 'SSD', 'Samsung SSD 860', 'Samsung', 500107862016, 'SATA', 'Ok', ''],
      ['disk0', 'NVMe', 'APPLE SSD AP4096Z', 'Apple', 4002222325760, 'PCIe', 'Ok', ''],
      ['disk4', 'USB', 'SanDisk 3.2Gen1', 'SanDisk', 30765219840, 'USB', 'not supported', 'SERIAL1'],
      ['disk5', 'USB', 'SanDisk 3.2Gen1', 'SanDisk', 30765219840, 'USB', 'not supported', ''],
      ['disk6', 'SSD', 'External SSD', '', 1000204886016, 'PCI-Express', 'Ok', '']
    ]);
    assert.deepStrictEqual(await require('../dist/darwin/keyboard.js').keyboard(), [{ name: 'Chicony USB Keyboard', vendor: 'Chicony', vendorId: '04f2', model: '0x0402', serial: '', connection: 'usb' }]);
    assert.deepStrictEqual(await require('../dist/darwin/mouse.js').mouse(), [{ name: 'USB Optical Mouse', type: 'Mouse', vendor: 'Logitech', vendorId: '046d', model: '0xc077', serial: 'S1', connection: 'usb' }]);
  } finally {
    Object.assign(exec, orig);
  }
});

test('osInfo platform is "windows" on win32', () => {
  // platform is fixed at module load - run in a child process as win32
  const dist = require('node:path').join(__dirname, '..', 'dist');
  const script = `
    Object.defineProperty(process, 'platform', { value: 'win32' });
    require(${JSON.stringify(`${dist}/common/host.js`)}).getFQDN = async () => '';
    require(${JSON.stringify(`${dist}/common/acceleration.js`)}).hwAcceleration = async () => [];
    require(${JSON.stringify(`${dist}/common/defaults.js`)}).initOsInfo().then((r) => console.log(r.platform));`;
  const out = require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  assert.strictEqual(out.trim(), 'windows');
});

test('get(): filter value containing ":"', async () => {
  const nic = (await si.networkInterfaces()).find((n) => n.mac && n.mac !== '00:00:00:00:00:00');
  if (!nic) return 'skipped (no interface with MAC)';
  const r = await si.get({ networkInterfaces: `iface, mac | mac:${nic.mac}` });
  assert.ok(r.networkInterfaces.length >= 1);
  assert.ok(r.networkInterfaces.every((n) => n.mac === nic.mac));
});

// runs fn in a child process with faked platform, files and command outputs, returns its JSON result
const onPlatform = (platform, { files = {}, outputs = [] }, fn) => {
  const dist = require('node:path').join(__dirname, '..', 'dist').replace(/\\/g, '/');
  const script = `
    Object.defineProperty(process, 'platform', { value: '${platform}' });
    const fsp = require('node:fs/promises');
    const os = require('node:os');
    const files = ${JSON.stringify(files)};
    const outputs = ${JSON.stringify(outputs)};
    const calls = [];
    const missing = () => { throw new Error('ENOENT'); };
    const delay = () => new Promise((resolve) => setTimeout(resolve, 5));
    fsp.readFile = async (file, opts) => { await delay(); return file in files ? (opts ? files[file] : Buffer.from(files[file])) : missing(); };
    fsp.access = fsp.stat = async (file) => (file in files ? { dev: Object.keys(files).indexOf(file) } : missing());
    fsp.statfs = async (path) => (path in files ? { bsize: 4096, blocks: 100, bfree: 50, bavail: 50, files: 10, ffree: 5 } : missing());
    fsp.readdir = async (dir) => { const names = Object.keys(files).filter((f) => f.startsWith(dir + '/')).map((f) => f.slice(dir.length + 1).split('/')[0]); return names.length ? [...new Set(names)] : missing(); };
    const exec = require('${dist}/common/exec.js');
    const run = (cmd) => { calls.push(cmd); return outputs.find(([match]) => cmd.includes(match)); };
    exec.exec = async (cmd) => { const out = run(cmd); return out ? { stdout: out[1], stderr: out[2] || '' } : missing(); };
    exec.execSave = async (cmd) => { const out = run(cmd); return { stdout: out ? out[1] : '', stderr: out ? out[2] || '' : 'not found' }; };
    exec.execSecure = async (cmd, args) => (run([cmd, ...args].join(' ')) || [])[1] || '';
    const load = (file) => require('${dist}/' + file);
    if (process.platform === 'win32') { load('common/windows.js').ps.exec = async (cmd) => (run(cmd) || [])[1] || ''; }
    (${fn})({ load, files, os, calls }).then((r) => { console.log(JSON.stringify(r)); process.exit(0); });`;
  return JSON.parse(require('node:child_process').execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
};

test('cpuCurrentLoad: parallel first calls, iowait and guest (linux)', () => {
  const r = onPlatform('linux', {}, async ({ load, files, os }) => {
    let times;
    // user, idle, iowait, guest in ms
    const set = (user, idle, iowait, guest) => {
      times = { user, nice: 0, sys: 0, idle, irq: 0 };
      files['/proc/stat'] = `cpu  0\n${[0, 1].map((i) => `cpu${i} ${user / 10} 0 0 ${idle / 10} ${iowait / 10} 0 0 0 ${guest / 10} 0`).join('\n')}\nintr 1\n`;
    };
    os.cpus = () => [0, 1].map(() => ({ times: { ...times } }));
    const { cpuCurrentLoad } = load('cpu-current-load.js');
    const wait = () => new Promise((resolve) => setTimeout(resolve, 210));
    const pick = ({ currentLoad, cpus: [cpu] }) => [currentLoad, cpu.load, cpu.loadIdle, cpu.loadIowait, cpu.loadGuest].map(Math.round);
    set(1000, 1000, 0, 0);
    const first = await Promise.all([cpuCurrentLoad(), cpuCurrentLoad()]);
    await wait();
    set(1100, 1100, 800, 0);
    const iowait = pick(await cpuCurrentLoad());
    await wait();
    set(1600, 1600, 800, 500);
    return { first: first.map((item) => item.cpus.length), iowait, guest: pick(await cpuCurrentLoad()) };
  });
  assert.deepStrictEqual(r, { first: [2, 2], iowait: [10, 10, 10, 80, 0], guest: [50, 50, 50, 0, 50] });
});

test('networkConnections: netstat warning without root (linux)', async () => {
  const netstat = 'tcp        0      0 10.0.0.2:22      10.0.0.9:5000      ESTABLISHED -\n';
  const r = onPlatform('linux', { outputs: [['netstat', netstat, 'Not all processes could be identified']] }, async ({ load }) => load('linux/network-connections.js').networkConnections());
  assert.deepStrictEqual(r.map((c) => [c.localPort, c.peerPort, c.state]), [['22', '5000', 'ESTABLISHED']]);
});

test('services: alias of a systemd unit (linux)', () => {
  const unit = 'Id=ssh.service\nNames=ssh.service sshd.service\nLoadState=loaded\nActiveState=active\nUnitFileState=enabled\nMainPID=800\n';
  const r = onPlatform('linux', { outputs: [['systemctl show', unit], ['ps ', '%CPU %MEM PID PPID\n 0.0  0.1 800 1\n']] }, async ({ load }) => {
    const { services } = load('linux/services.js');
    return [await services('sshd'), await services('ssh,sshd,nope'), await services('*')].map((list) => list.map((s) => [s.name, s.running, s.pids]));
  });
  assert.deepStrictEqual(r, [[['sshd', true, [800]]], [['ssh', true, [800]], ['sshd', true, [800]], ['nope', false, []]], [['ssh', true, [800]]]]);
});

test('processLoad: names with spaces, kernel threads, long names', () => {
  const ps = '  PID  PPID %CPU %MEM COMMAND\n';
  const run = (platform, lines, names) =>
    onPlatform(platform, { outputs: [['ps ', ps + lines]] }, `async ({ load }) => {
      const { processLoad } = load('linux/process-load.js');
      return [await processLoad(${JSON.stringify(names)}), await processLoad('*')].map((list) => list.map((p) => [p.proc, p.pids]));
    }`);
  assert.deepStrictEqual(run('linux', ' 5 2 0.0 0.0 kworker/0:1-events\n 6 2 0.0 0.0 kworker/u8:2\n 7 1 0.0 0.1 postgres_export\n 8 1 0.0 0.1 Web Content\n 9 1 0.0 0.0 node <defunct>\n', 'kworker,postgres_exporter,web content,nope'), [
    [['kworker', [5, 6]], ['postgres_exporter', [7]], ['web content', [8]], ['nope', []]],
    [['kworker', [5, 6]], ['postgres_export', [7]], ['Web Content', [8]], ['node', [9]]]
  ]);
  assert.deepStrictEqual(run('darwin', ' 5 1 0.0 0.0 /Library/Application Support/Foo Bar.app/Contents/MacOS/Foo Bar\n', 'foo bar'), [[['foo bar', [5]]], [['Foo Bar', [5]]]]);
});

test('default route: without gateway, multipath, metric', () => {
  const { parseDefaultRoute } = require('../dist/linux/network-interface-default.js');
  const { parseDefaultRoutes } = require('../dist/common/windows.js');
  const lan = '10.0.0.0/24 dev eth9 proto kernel scope link src 10.0.0.5\n';
  for (const [route, iface] of [
    ['default via 1.1.1.1 dev eth0 proto dhcp metric 100', 'eth0'],
    ['default dev ppp0 scope link', 'ppp0'],
    ['none default dev venet0 scope link', 'venet0'],
    ['default via inet6 fe80::1 dev eth0 proto bgp', 'eth0'],
    ['default proto static metric 100 \n\tnexthop via 1.1.1.1 dev eth1 weight 1 \n\tnexthop via 2.2.2.1 dev eth2 weight 1 ', 'eth1'],
    ['blackhole 10.1.0.0/16', '']
  ]) {
    assert.strictEqual(parseDefaultRoute(`${route}\n${lan}`), iface, route);
  }
  const row = (gateway, ip, metric) => `          0.0.0.0          0.0.0.0   ${gateway}   ${ip}   ${metric}\r\n`;
  const netstat = `${row('192.168.2.1', '192.168.2.20', 50)}${row('192.168.1.1', '192.168.1.10', 25)}Persistent Routes:\r\n${row('192.168.9.1', '', 'Default')}`;
  assert.deepStrictEqual(parseDefaultRoutes(netstat)[0], { gateway: '192.168.1.1', ip: '192.168.1.10', metric: 25 });
});

test('fsSize: rw of container root and zfs, parallel calls (linux)', () => {
  const mounts = 'overlay / overlay rw,relatime 0 0\n/dev/vda1 /etc/hosts ext4 rw,relatime 0 0\nrpool/data /data zfs rw,xattr 0 0\n/dev/vdb1 /ro ext4 ro,relatime,errors=remount-rw 0 0\n';
  const files = { '/proc/mounts': mounts, '/': '', '/etc/hosts': '', '/data': '', '/ro': '' };
  const expected = [['/', true], ['/etc/hosts', true], ['/data', true], ['/ro', false]];
  const run = (data, outputs) =>
    onPlatform('linux', { files: data, outputs }, async ({ load }) => {
      const { fsSize } = load('linux/fs-size.js');
      return (await Promise.all([fsSize([]), fsSize([])])).map((list) => list.map((fs) => [fs.mount, fs.rw]));
    });
  assert.deepStrictEqual(run(files, []), [expected, expected]);
  // statfs() not usable: df
  const df = `Filesystem Type 1024-blocks Used Available Capacity Mounted on\n${mounts.trim().split('\n').map((line) => `${line.split(' ')[0]} ${line.split(' ')[2]} 400 200 200 50% ${line.split(' ')[1]}`).join('\n')}\n`;
  assert.deepStrictEqual(run({ '/proc/mounts': mounts }, [['df -', df]]), [expected, expected]);
});

test('cpuTemperature: Tctl before Tccd1, thermal zone without sensors (linux)', () => {
  const hwmon = '/sys/class/hwmon/hwmon0/temp';
  const run = (files) => onPlatform('linux', { files }, async ({ load }) => load('linux/cpu-temperature.js').cpuTemperature());
  assert.strictEqual(run({ [`${hwmon}1_label`]: 'Tctl\n', [`${hwmon}1_input`]: '71500\n', [`${hwmon}3_label`]: 'Tccd1\n', [`${hwmon}3_input`]: '48250\n' }).main, 71.5);
  const zone = '/sys/class/thermal/thermal_zone0';
  assert.strictEqual(run({ [`${zone}/type`]: 'soc-thermal\n', [`${zone}/temp`]: '46230\n' }).main, 46.23);
});

test('osInfo: machine id without disk access (linux)', () => {
  const r = onPlatform('linux', { files: { '/etc/machine-id': 'ABC\n', '/etc/os-release': 'NAME="Debian"\n' } }, async ({ load, calls }) => {
    const { serial } = await load('linux/os-info.js').osInfo();
    return { serial, disks: calls.filter((cmd) => /lsblk|smartctl/.test(cmd)) };
  });
  assert.deepStrictEqual(r, { serial: 'abc', disks: [] });
});

test('blockDevices: md label and uuid without root', async () => {
  const device = { name: 'md0', type: 'raid1', label: 'data', uuid: 'fs-uuid', fsType: 'ext4' };
  const orig = exec.execSecure;
  exec.execSecure = async () => '';
  try {
    const [md] = await filesys.raidMatchLinux([device]);
    assert.deepStrictEqual([md.label, md.uuid], ['data', 'fs-uuid']);
  } finally {
    exec.execSecure = orig;
  }
});

test('battery: designed capacity from energy values, low battery is discharging', () => {
  const uevent = 'POWER_SUPPLY_STATUS=Discharging\nPOWER_SUPPLY_VOLTAGE_NOW=12000000\nPOWER_SUPPLY_ENERGY_FULL_DESIGN=50000000\nPOWER_SUPPLY_ENERGY_FULL=43210000\n';
  const [linux] = onPlatform('linux', { files: { '/sys/class/power_supply/BAT0/uevent': uevent } }, async ({ load }) => load('linux/battery.js').battery());
  assert.deepStrictEqual([linux.designedCapacity, linux.maxCapacity], [50000, 43210]);
  const win = (status) => onPlatform('win32', { outputs: [['Win32_Battery', `\r\n\r\nBatteryStatus : ${status}\r\nEstimatedChargeRemaining : 40\r\nDeviceID : X\r\n\r\n`]] }, async ({ load }) => load('windows/battery.js').battery())[0];
  assert.deepStrictEqual([1, 2, 4, 5, 6, 8].map((status) => win(status).isCharging), [false, true, false, false, true, true]);
});

test('networkInterfaces: cache with a disconnected adapter (windows)', () => {
  const nic = (name, connection, mac) => `Name : ${name}\r\nNetConnectionID : ${connection}\r\nNetEnabled : True\r\nNetConnectionStatus : 2\r\nMACAddress : ${mac}\r\n\r\n`;
  const nics = `\r\n\r\n${nic('Intel', 'Ethernet', 'AA:AA:AA:AA:AA:AA')}${nic('Bluetooth Device', 'Bluetooth', 'CC:CC:CC:CC:CC:CC')}#-#-#-#\r\n`;
  const r = onPlatform('win32', { outputs: [['Win32_NetworkAdapter ', nics]] }, async ({ load, os, calls }) => {
    os.networkInterfaces = () => ({ Ethernet: [{ address: '192.168.1.10', netmask: '255.255.255.0', family: 'IPv4', mac: 'aa:aa:aa:aa:aa:aa', internal: false }] });
    const { networkInterfaces } = load('windows/network-interfaces.js');
    const first = await networkInterfaces('', true);
    calls.length = 0;
    return { first: first.length, cached: (await networkInterfaces('', false)).length, calls: calls.length };
  });
  assert.deepStrictEqual(r, { first: 2, cached: 2, calls: 0 });
});

test('gpu: vram without registry value (windows)', () => {
  const id = 'PCI\\VEN_15AD&DEV_0405&SUBSYS_040515AD&REV_00';
  const outputs = [
    ['win32_VideoController', `\r\n\r\nAdapterRAM : 268435456\r\nName : VMware SVGA 3D\r\nPNPDeviceID : ${id}\\3\r\n\r\n`],
    ['gp "HKLM', `\r\n\r\nMatchingDeviceId : ${id}\r\nHardwareInformation.qwMemorySize : \r\n\r\n`]
  ];
  const [controller] = onPlatform('win32', { outputs }, async ({ load }) => load('windows/gpu.js').gpu());
  assert.strictEqual(controller.vram, 256);
});

test('gpu, displays: PCI locations only queried when the adapters change (windows)', () => {
  const r = onPlatform('win32', { outputs: [['win32_VideoController', ''], ['Get-PnpDevice', '']] }, async ({ load, calls }) => {
    const { gpu } = load('windows/gpu.js');
    const { displays } = load('windows/displays.js');
    const a = 'PCI\\VEN_10DE&DEV_2204&SUBSYS_38801462&REV_A1\\4&1&0&0008';
    const b = 'PCI\\VEN_1002&DEV_7550&SUBSYS_24111002&REV_C0\\6&2&0&0019';
    const set = (ids, located = ids) => {
      outputs[0][1] = `\r\n\r\n${ids.map((id) => `Name : GPU\r\nPNPDeviceID : ${id}\r\nAdapterCompatibility : X\r\n\r\n`).join('')}`;
      outputs[1][1] = located.map((id) => `${id}|PCI bus ${id === a ? 1 : 3}, device 0, function 0\r\n`).join('');
    };
    const step = async (fn = gpu) => {
      calls.length = 0;
      const addresses = (await fn()).map((item) => item.busAddress);
      return [calls.filter((cmd) => cmd.includes('Get-PnpDevice ')).length, ...addresses];
    };
    const steps = [];
    set(['ROOT\\BASICDISPLAY\\0000']);
    steps.push(await step());
    set([a], []);
    steps.push(await step());
    set([a]);
    steps.push((await step(displays))[0], await step());
    set([a, b], [a]);
    steps.push(await step());
    set([a, b]);
    steps.push(await step(), await step());
    set([a]);
    steps.push(await step(), await step());
    // failed win32_VideoController query: known addresses stay available for displays()
    steps.push([...(await load('common/windows.js').windowsPciBusAddresses('')).values()]);
    return steps;
  });
  assert.deepStrictEqual(r, [[0, ''], [1, ''], 1, [0, '01:00.0'], [1, '01:00.0', ''], [1, '01:00.0', '03:00.0'], [0, '01:00.0', '03:00.0'], [1, '01:00.0'], [0, '01:00.0'], ['01:00.0']]);
});

test('gpu: system_profiler only queried once on Apple Silicon (macOS)', () => {
  const r = onPlatform('darwin', { outputs: [['SPDisplaysDataType', '']] }, async ({ load, os, calls }) => {
    const { gpu } = load('darwin/gpu.js');
    const plist = '<plist version="1.0"><array><dict><key>_items</key><array><dict><key>sppci_model</key><string>Apple M1</string><key>sppci_bus</key><string>spdisplays_builtin</string></dict></array></dict></array></plist>';
    const step = async () => {
      calls.length = 0;
      const models = (await gpu()).map((item) => {
        const { model } = item;
        item.model = 'changed by caller';
        return model;
      });
      return [calls.length, ...models];
    };
    os.arch = () => 'x64';
    outputs[0][1] = plist;
    const steps = [await step(), await step()];
    os.arch = () => 'arm64';
    outputs[0][1] = '';
    steps.push(await step());
    outputs[0][1] = plist;
    steps.push(await step(), await step(), await step());
    return steps;
  });
  assert.deepStrictEqual(r, [[1, 'Apple M1'], [1, 'Apple M1'], [1], [1, 'Apple M1'], [0, 'Apple M1'], [0, 'Apple M1']]);
});

test('networkInterfaces: speed of wireless interfaces (linux)', () => {
  const r = onPlatform('linux', { files: { '/sys/class/net/wlan0/phy80211': '' }, outputs: [['iw dev wlan0 link', 'Connected\n\ttx bitrate: 866.7 MBit/s VHT-MCS 9\n']] }, async ({ load, os }) => {
    os.networkInterfaces = () => ({ wlan0: [{ address: '10.0.0.2', netmask: '255.255.255.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:ff', internal: false }] });
    return (await load('linux/network-interfaces.js').networkInterfaces('', true)).map((n) => n.speed);
  });
  assert.deepStrictEqual(r, [866.7]);
});

test('wifiInterfaces, wifiConnections: localized service name (macOS)', async () => {
  const dict = (values) => `<dict>${Object.entries(values).map(([key, value]) => `<key>${key}</key>${value}`).join('')}</dict>`;
  const str = (value) => `<string>${value}</string>`;
  const service = (name, hardware, iface) => dict({ _name: str(name), hardware: str(hardware), interface: str(iface) });
  const section = (type, items) => dict({ _SPCommandLineArguments: `<array>${str(type)}</array>`, _items: `<array>${items}</array>` });
  const net = section('SPNetworkDataType', service('LAN', 'Ethernet', 'en5') + service('WLAN', 'AirPort', 'en0'));
  const current = dict({ _name: str('Home'), spairport_network_channel: str('36 (5GHz, 80MHz)'), spairport_signal_noise: str('-50 dBm / -90 dBm') });
  const airport = section('SPAirPortDataType', dict({ spairport_airport_interfaces: `<array>${dict({ spairport_current_network_information: current })}</array>` }));
  const plist = (body) => `<?xml version="1.0"?>\n<plist version="1.0">\n<array>${body}</array>\n</plist>\n`;
  const orig = exec.exec;
  exec.exec = async (cmd) => ({ stdout: plist(cmd.includes('SPAirPort') ? net + airport : net), stderr: '' });
  try {
    assert.deepStrictEqual((await require('../dist/darwin/wifi-interfaces.js').wifiInterfaces()).map((w) => [w.id, w.iface]), [['WLAN', 'en0']]);
    assert.deepStrictEqual((await require('../dist/darwin/wifi-connections.js').wifiConnections()).map((w) => [w.id, w.iface, w.channel]), [['WLAN', 'en0', 36]]);
  } finally {
    exec.exec = orig;
  }
});

test('blockDevices: removable (macOS)', async () => {
  const info = (id, removable) => `   Device Identifier:         ${id}\n   Device Node:               /dev/${id}\n   Whole:                     Yes\n   Device / Media Name:       X\n   Removable Media:           ${removable}\n`;
  const r = onPlatform('darwin', { outputs: [['diskutil', `${info('disk0', 'Fixed')}**********\n\n${info('disk4', 'Removable')}**********\n\n`]] }, async ({ load }) => load('darwin/block-devices.js').blockDevices());
  assert.deepStrictEqual(r.map((d) => [d.name, d.removable]), [['/dev/disk0', false], ['/dev/disk4', true]]);
});

test('wifiConnections: active access point, 6 GHz frequency (linux)', () => {
  const ap = (active, bssid, chan, freq) => `ACTIVE:${active}\nSSID:Home\nBSSID:${bssid}\nMODE:Infra\nCHAN:${chan}\nFREQ:${freq} MHz\nSIGNAL:60\nSECURITY:WPA3\n`;
  const outputs = [
    ['wifi list', ap('no', 'AA:00:00:00:00:01', 36, 5180) + ap('yes', 'AA:00:00:00:00:02', 5, 5975)],
    ['device show wlan0', 'GENERAL.DEVICE:wlan0\nGENERAL.CONNECTION:Home\n'],
    ['iw dev', 'phy#0\n\tInterface wlan0\n\t\tifindex 3\n\t\taddr aa:bb:cc:dd:ee:ff\n']
  ];
  const r = onPlatform('linux', { outputs }, async ({ load }) => [await load('linux/wifi-connections.js').wifiConnections(), await load('linux/wifi-networks.js').wifiNetworks()]);
  assert.deepStrictEqual(r.map((list) => list.map((w) => [w.bssid, w.channel, w.frequency])), [
    [['aa:00:00:00:00:02', 5, 5975]],
    [['aa:00:00:00:00:01', 36, 5180], ['aa:00:00:00:00:02', 5, 5975]]
  ]);
});

test('wifiNetworks, wifiConnections: 6 GHz, one system_profiler run (macOS)', () => {
  const dict = (values) => `<dict>${Object.entries(values).map(([key, value]) => `<key>${key}</key>${value}`).join('')}</dict>`;
  const section = (type, item) => dict({ _SPCommandLineArguments: `<array><string>${type}</string></array>`, _items: `<array>${dict(item)}</array>` });
  const wifi = (name, channel) => dict({ _name: `<string>${name}</string>`, spairport_network_channel: `<string>${channel}</string>`, spairport_signal_noise: '<string>-50 dBm / -90 dBm</string>' });
  const iface = dict({ spairport_current_network_information: wifi('Home', '37 (6GHz, 160MHz)'), spairport_airport_other_local_wireless_networks: `<array>${wifi('A', '149 (6GHz, 80MHz)')}${wifi('B', '149 (5GHz, 80MHz)')}</array>` });
  const net = section('SPNetworkDataType', { _name: '<string>Wi-Fi</string>', hardware: '<string>AirPort</string>', interface: '<string>en0</string>' });
  const plist = `<?xml version="1.0"?>\n<plist version="1.0">\n<array>${net}${section('SPAirPortDataType', { spairport_airport_interfaces: `<array>${iface}</array>` })}</array>\n</plist>\n`;
  const r = onPlatform('darwin', { outputs: [['system_profiler', plist]] }, async ({ load, calls }) => {
    const [networks, connections] = await Promise.all([load('darwin/wifi-networks.js').wifiNetworks(), load('darwin/wifi-connections.js').wifiConnections()]);
    return { networks: networks.map((w) => w.frequency), connections: connections.map((w) => w.frequency), calls: calls.length };
  });
  assert.deepStrictEqual(r, { networks: [6695, 5745], connections: [6135], calls: 1 });
});

test('wifiNetworks: SSID with ":", 6 GHz (windows)', () => {
  const netsh = ['', 'SSID 1 : a:b', '    Network type : Infrastructure', '    Authentication : WPA3-Personal', '    Encryption : CCMP', '    BSSID 1 : aa:bb:cc:dd:ee:ff', '         Signal : 80%', '         Radio type : 802.11ax', '         Band : 6 GHz', '         Channel : 37', '         Basic rates : 6'];
  const r = onPlatform('win32', { outputs: [['netsh', ['x', ...netsh].join('\r\n')]] }, async ({ load }) => load('windows/wifi-networks.js').wifiNetworks());
  assert.deepStrictEqual(r.map((w) => [w.ssid, w.channel, w.frequency]), [['a:b', 37, 6135]]);
});

test('fsStats: no negative rates after unmount', () => {
  Object.assign(filesys._fs_speed, { ms: Date.now() - 1000, bytes_read: 5000, bytes_write: 5000 });
  const drop = filesys.calcFsSpeed(1000, 6000);
  assert.deepStrictEqual([drop.rx, drop.rx_sec, drop.wx_sec, drop.tx_sec], [1000, null, null, null]);
  filesys._fs_speed.ms = Date.now() - 1000;
  assert.ok(filesys.calcFsSpeed(2000, 6000).rx_sec > 0);
});

test('users: login of today shortly after midnight', () => {
  const r = onPlatform('darwin', {}, async ({ load }) => {
    process.env.TZ = 'Asia/Tokyo';
    const RealDate = Date;
    global.Date = class extends RealDate {
      constructor(...args) {
        super(...(args.length ? args : ['2026-06-09T15:30:00Z']));
      }
    };
    return ['Jun 10', 'Jun 11'].map(load('common/datetime.js').parseDateUnix);
  });
  assert.deepStrictEqual(r, ['2026-06-10', '2025-06-11']);
});

test('gpu: bus address with PCI domain (linux)', () => {
  const outputs = [
    ['dmidecode -t 9', '\tBus Address: 0000:01:00.0\n'],
    ['lspci', '0000:01:00.0 VGA compatible controller: NVIDIA Corporation GA102 (rev a1)\n\tSubsystem: X\n'],
    ['clinfo', '[NV/0] CL_DEVICE_TYPE CL_DEVICE_TYPE_GPU\n[NV/0] CL_DEVICE_VENDOR NVIDIA Corporation\n[NV/0] CL_DEVICE_NAME RTX 3080\n[NV/0] CL_DEVICE_PCI_BUS_ID_NV 1\n[NV/0] CL_DEVICE_PCI_SLOT_ID_NV 0\n[NV/0] CL_DEVICE_GLOBAL_MEM_SIZE 1073741824\n']
  ];
  const r = onPlatform('linux', { outputs }, async ({ load }) => load('linux/gpu.js').gpu());
  assert.deepStrictEqual(r.map((g) => [g.busAddress, g.bus, g.vram]), [['01:00.0', 'PCIe', 1024]]);
});

test('gpu: power draw and limit of AMD and Intel GPUs (linux)', () => {
  const hwmon = (card, values) => Object.entries(values).map(([name, value]) => [`/sys/class/drm/${card}/device/hwmon/hwmon${card.slice(4)}/${name}`, `${value}\n`]);
  const files = Object.fromEntries([
    ...hwmon('card0', { power1_average: 45000000, power1_cap: 220000000 }),
    ...hwmon('card1', { power1_input: 60000000, power1_average: 50000000, power1_max: 190000000, power1_cap: 180000000 }),
    ...hwmon('card2', { temp1_input: 40000 })
  ]);
  const r = onPlatform('linux', { files }, async ({ load }) => {
    require('node:fs/promises').readlink = async (link) => `../../0000:0${link.match(/card(\d)/)[1]}:00.0`;
    return load('linux/gpu.js').drmDevices();
  });
  assert.deepStrictEqual(r.map((d) => [d.busAddress, d.powerDraw, d.powerLimit]), [['00:00.0', 45, 220], ['01:00.0', 60, 190], ['02:00.0', null, null]]);
});

test('diskLayout: no zvols and eMMC boot partitions (linux)', () => {
  const disk = (name) => ({ name, path: `/dev/${name}`, type: 'disk', size: 1000, model: null, mountpoint: null, label: null, fstype: null, parttype: null });
  const lsblk = JSON.stringify({ blockdevices: ['vda', 'mmcblk0', 'mmcblk0boot0', 'zd16'].map(disk) });
  const r = onPlatform('linux', { outputs: [['lsblk', lsblk]] }, async ({ load }) => load('linux/disk-layout.js').diskLayout());
  assert.deepStrictEqual(r.map((d) => d.device), ['/dev/vda', '/dev/mmcblk0']);
});

test('cpu, cpuCache, cpuFlags: cache sizes, core counts (linux)', () => {
  assert.deepStrictEqual(['32K', '1.5 MiB (3 instances)', '1 GiB', '32768', 'unknown size'].map(parse.parseCacheSize), [32768, 1572864, 1073741824, 32768, null]);
  const run = (count, lscpu) =>
    onPlatform('linux', { outputs: [['lscpu', lscpu], ['dmidecode', '']], files: { '/proc/cpuinfo': 'processor : 0\nflags : fpu vmx\n' } }, `async ({ load, os }) => {
      os.cpus = () => Array(${count}).fill({ model: 'X', speed: 1000 });
      const c = await load('linux/cpu.js').cpu();
      return [c.physicalCores, c.performanceCores, c.efficiencyCores, c.cache.l2, (await load('linux/cpu-cache.js').cpuCache()).l2, c.flags];
    }`);
  const block = (threads, cores, sockets) => `Thread(s) per core: ${threads}\nCore(s) per socket: ${cores}\nSocket(s): ${sockets}\n`;
  const l2 = 'L2 cache: 2.5 MiB (8 instances)\n';
  // POWER9, big.LITTLE, hybrid x86, plain SMT
  assert.deepStrictEqual(run(128, block(4, 16, 2) + l2), [32, 32, 0, 2621440, 2621440, 'fpu vmx']);
  assert.deepStrictEqual(run(8, block(1, 4, 1) + block(1, 2, 2) + l2).slice(0, 3), [8, 8, 0]);
  assert.deepStrictEqual(run(24, block(2, 16, 1) + l2).slice(0, 3), [16, 8, 8]);
  assert.deepStrictEqual(run(16, block(2, 8, 1) + l2).slice(0, 3), [8, 8, 0]);
});

test('processes: ":" in arguments and process titles', () => {
  const line = (pid, command) => `${pid} 1 0.0 0.1 20 1000 500 0 00:05 S ? root 00:00:00 ${command}\n`;
  const ps = `PID PPID %CPU %MEM PRI VSZ RSS NI ELAPSED S TT USER TIME COMMAND\n${line(5, 'dbus-daemon --system --address=systemd:')}${line(6, 'redis-server *:6379')}${line(7, 'nginx: master process /usr/sbin/nginx')}`;
  const r = onPlatform('darwin', { outputs: [['ps ', ps]] }, async ({ load }) => load('linux/processes.js').processes());
  assert.deepStrictEqual(r.list.map((p) => [p.command, p.params]), [['dbus-daemon', '--system --address=systemd:'], ['redis-server', '*:6379'], ['nginx', '']]);
});

test('printer: default printer, model (linux)', () => {
  const conf = '# CUPS v2.4.2\n<DefaultPrinter HP>\nPrinterId 1\nInfo HP Laser\n</DefaultPrinter>\n<Printer Brother>\nPrinterId 2\nInfo Brother\n</Printer>\n';
  const r = onPlatform('linux', { outputs: [['conf', conf]] }, async ({ load }) => {
    load('common/files.js').readFileMax = async () => (await load('common/exec.js').exec('conf')).stdout;
    return load('linux/printer.js').printer();
  });
  assert.deepStrictEqual(r.map((p) => [p.name, p.model, p.default, p.engineVersion]), [['HP Laser', 'HP', true, '2.4.2'], ['Brother', 'Brother', false, '2.4.2']]);
});

test('services: special characters never reach PowerShell (windows)', () => {
  const service = (name) => `Name      : ${name}\r\nCaption   : SQL\r\nStarted   : True\r\nStartMode : Auto\r\nProcessId : 7\r\n`;
  const run = (names) =>
    onPlatform('win32', { outputs: [['Win32_Service', `${service('MSSQL$SQLEXPRESS')}\r\n${service('Spooler')}`]] }, `async ({ load, calls }) => {
      const list = await load('windows/services.js').services(${JSON.stringify(names)});
      return [list.map((s) => [s.name, s.running]), calls[0]];
    }`);
  const [list, cmd] = run("MSSQL$SQLEXPRESS, x'$(calc)");
  assert.deepStrictEqual(list, [['mssql$sqlexpress', true], ["x'$(calc)", false]]);
  assert.strictEqual(cmd, 'Get-CimInstance Win32_Service | select Name,Caption,Started,StartMode,ProcessId | fl');
  const [safe, safeCmd] = run('spooler');
  assert.deepStrictEqual(safe, [['spooler', true]]);
  assert.ok(safeCmd.includes("Name='spooler'"));
  assert.deepStrictEqual(run('"spooler"')[0], [['spooler', true]]);
});

test('users: several sessions (windows)', () => {
  const user = (name, id) => `user      : ${name}\r\ndomain    : PC\r\nsessionid : ${id}\r\n\r\n`;
  const r = onPlatform('win32', { outputs: [['Win32_LogonSession', `#-#-#-##-#-#-#\r\n\r\n${user('anna', 1)}${user('anna', 1)}${user('ben', 2)}#-#-#-#`]] }, async ({ load }) => load('windows/users.js').users());
  assert.deepStrictEqual(r.map((u) => [u.user, u.tty]), [['anna', '1'], ['ben', '2']]);
  const query = ' USERNAME              SESSIONNAME        ID  STATE   IDLE TIME  LOGON TIME\r\n>anna                  console             1  Active      none   1/2/2027 8:00 AM\r\n anna                  rdp-tcp#3           2  Active          .   1/2/2027 9:00 AM\r\n anna                                      3  Disc            .   1/2/2027 9:00 AM\r\n';
  const same = onPlatform('win32', { outputs: [['Win32_LogonSession', `#-#-#-##-#-#-#\r\n\r\n${user('anna', 1)}${user('anna', 2)}${user('anna', 3)}#-#-#-#\r\n${query}`]] }, async ({ load }) => load('windows/users.js').users());
  assert.deepStrictEqual(same.map((u) => u.tty), ['console', 'rdp-tcp#3', '3']);
});

test('diskLayout: equal serial numbers, parallel calls (windows)', () => {
  const drive = (i) => ({ Caption: `Disk ${i}`, Size: 1000, DeviceId: `\\\\.\\PHYSICALDRIVE${i}`, SerialNumber: 'S' });
  const physical = [{ DeviceId: '1', BusType: 'USB', MediaType: 'SSD', FriendlyName: 'x', SerialNumber: 'S', Size: 1000 }, { DeviceId: '0', BusType: 'NVMe', MediaType: 'HDD', FriendlyName: 'y', SerialNumber: 'S', Size: 1000 }];
  const outputs = [
    ['Win32_DiskDrive', [drive(0), drive(1)]],
    ['Get-PhysicalDisk', physical],
    ['WHERE smartctl', 'C:\\smartctl.exe\r\n'],
    ['smartctl --scan', '{"devices":[]}']
  ];
  const r = onPlatform('win32', { outputs }, async ({ load, calls }) => {
    const exec = load('common/exec.js');
    const orig = exec.exec;
    exec.exec = async (cmd) => new Promise((resolve) => setTimeout(() => resolve(orig(cmd)), 20));
    const { diskLayout } = load('windows/disk-layout.js');
    const [disks] = await Promise.all([diskLayout(), diskLayout()]);
    return [disks.map((d) => [d.device, d.interfaceType, d.type]), calls.filter((cmd) => cmd.includes('--scan')).length];
  });
  assert.deepStrictEqual(r, [[['\\\\.\\PHYSICALDRIVE0', 'NVMe', 'HD'], ['\\\\.\\PHYSICALDRIVE1', 'USB', 'SSD']], 2]);
});

test('dates independent of the Windows calendar', () => {
  const fs = require('node:fs');
  const dir = require('node:path').join(__dirname, '..', 'dist', 'windows');
  const calls = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).flatMap((f) => fs.readFileSync(`${dir}/${f}`, 'utf8').match(/ToString\(["']yyyy[^)]*\)/g) || []);
  assert.strictEqual(calls.length, 4);
  assert.ok(calls.every((call) => call.includes('InvariantCulture')));
});

test('networkInterfaces: global address before link local (linux)', () => {
  const r = onPlatform('linux', {}, async ({ load, os }) => {
    const address = (family, value) => ({ address: value, netmask: 'm', family, mac: 'aa:bb:cc:dd:ee:ff', internal: false });
    os.networkInterfaces = () => ({
      eth0: [address('IPv4', '169.254.1.1'), address('IPv4', '10.0.0.2'), address('IPv4', '10.0.0.3'), address('IPv6', 'fe80::1'), address('IPv6', '2001:db8::1')],
      eth1: [address('IPv4', '169.254.1.2'), address('IPv6', 'fe80::2')]
    });
    return (await load('linux/network-interfaces.js').networkInterfaces('', true)).map((n) => [n.ip4, n.ip6]);
  });
  assert.deepStrictEqual(r, [['10.0.0.2', '2001:db8::1'], ['169.254.1.2', 'fe80::2']]);
});

test('networkInterfaces: first global address (windows)', () => {
  const r = onPlatform('win32', {}, async ({ load, os }) => {
    const address = (family, value) => ({ address: value, netmask: 'm', family, mac: 'aa:bb:cc:dd:ee:ff', internal: false });
    os.networkInterfaces = () => ({ LAN: [address('IPv6', 'fe80::1'), address('IPv6', '2001:db8::1'), address('IPv4', '169.254.1.1'), address('IPv4', '10.0.0.2'), address('IPv4', '169.254.1.2')] });
    return (await load('windows/network-interfaces.js').networkInterfaces('', true)).map((n) => [n.ip4, n.ip6]);
  });
  assert.deepStrictEqual(r, [['10.0.0.2', '2001:db8::1']]);
});

test('osInfo, uuid: sysctl output of OpenBSD and NetBSD', () => {
  const run = (sep) =>
    onPlatform('openbsd', { outputs: [['sysctl', ['kern.ostype', 'kern.osrelease', 'kern.hostuuid'].map((key, i) => `${key}${sep}${['OpenBSD', '7.6', 'AB-CD'][i]}`).join('\n')]] }, async ({ load }) => {
      const os = await load('bsd/os-info.js').osInfo();
      return [os.distro, os.release, os.serial, (await load('bsd/uuid.js').uuid()).os];
    });
  [': ', '=', ' = '].forEach((sep) => assert.deepStrictEqual(run(sep), ['OpenBSD', '7.6', 'AB-CD', 'ab-cd'], sep));
});

test('inetCheckSite: http on port 443', async () => {
  const { checkWebsite } = require('../dist/common/internet.js');
  assert.ok(!/not supported/.test((await checkWebsite('http://127.0.0.1:443/', 500)).message));
});

test('networkConnections: ss states and process names (linux)', () => {
  const row = (state, users) => `tcp   ${state} 0      0      10.0.0.2:22      10.0.0.9:5000 ${users}\n`;
  const ss = row('FIN-WAIT-1', '') + row('CLOSE-WAIT', 'users:(("tmux: server",pid=12,fd=3))') + row('ESTAB', 'users:(("Web Content",pid=13,fd=3),("x",pid=14,fd=3))');
  const r = onPlatform('linux', { outputs: [['ss -tunap', ss]] }, async ({ load, calls }) => [await load('linux/network-connections.js').networkConnections(), calls.find((cmd) => cmd.includes('ss -tunap'))]);
  assert.deepStrictEqual(r[0].map((c) => [c.state, c.process, c.pid]), [['FIN_WAIT1', '', null], ['CLOSE_WAIT', 'tmux', 12], ['ESTABLISHED', 'Web Content', 13]]);
  assert.ok(r[1].includes('FIN-WAIT-1') && r[1].includes('FIN-WAIT-2'));
});

test('time: zone name with TZ set', () => {
  const run = (tz) =>
    onPlatform('linux', { outputs: [['date', 'EST\n-0500\nlrwxrwxrwx 1 root root 33 Jan 1 2026 /etc/localtime -> /usr/share/zoneinfo/Europe/Vienna\n']] }, `async ({ load }) => {
      process.env.TZ = ${JSON.stringify(tz)};
      return (await load('linux/time.js').nixTime()).timezoneName;
    }`);
  assert.deepStrictEqual(['America/New_York', ':America/New_York', '', ':/etc/localtime'].map(run).filter((_, i) => i !== 1), ['America/New_York', 'Europe/Vienna', 'Europe/Vienna']);
  // not known to Intl
  assert.strictEqual(typeof run('UTC0'), 'string');
});

test('battery: finishing charge, unknown remaining time (macOS)', () => {
  const run = (state) =>
    onPlatform('darwin', { outputs: [['ioreg', `"AppleRawMaxCapacity" = 5000\n"AppleRawCurrentCapacity" = 4900\n"TimeRemaining" = 65535\n -InternalBattery-0 (id=1)\t99%; ${state}; 0:10 remaining present: true\n`]] }, async ({ load }) => load('darwin/battery.js').battery()).map((b) => [b.isCharging, b.acConnected, b.timeRemaining]);
  assert.deepStrictEqual(['finishing charge', 'discharging'].map(run), [[[true, true, null]], [[false, false, null]]]);
});

test('blockDevices: disk1 is not the parent of disk10 (macOS)', () => {
  const info = (id, whole) => `   Device Identifier:         ${id}\n   Device Node:               /dev/${id}\n   Whole:                     ${whole}\n   Device / Media Name:       ${id}\n${whole === 'No' ? '   Partition Type:            Apple_APFS\n' : ''}`;
  const ids = [['disk10', 'Yes'], ['disk1', 'Yes'], ['disk10s1', 'No'], ['disk1s1', 'No']];
  const r = onPlatform('darwin', { outputs: [['diskutil', `${ids.map(([id, whole]) => info(id, whole)).join('**********\n\n')}**********\n\n`]] }, async ({ load }) => load('darwin/block-devices.js').blockDevices());
  assert.deepStrictEqual(Object.fromEntries(r.map((d) => [d.name, d.device])), { '/dev/disk10': '/dev/disk10', '/dev/disk1': '/dev/disk1', '/dev/disk10s1': '/dev/disk10', '/dev/disk1s1': '/dev/disk1' });
});

test('networkConnections: CLOSED and SYN_RCVD (macOS)', () => {
  const header = 'Active Internet connections (including servers)\nProto Recv-Q Send-Q  Local Address          Foreign Address        (state)      rhiwat  shiwat    pid   epid\n';
  const row = (state) => `tcp4       0      0  10.0.0.2.22     10.0.0.9.5000   ${state}   131072  131072   77   0\n`;
  const r = onPlatform('darwin', { outputs: [['netstat', header + ['CLOSED', 'SYN_RCVD', 'ESTABLISHED'].map(row).join('')], ['ps ', '77 sshd\n']] }, async ({ load }) => load('darwin/network-connections.js').networkConnections());
  assert.deepStrictEqual(r.map((c) => [c.state, c.pid]), [['CLOSED', 77], ['SYN_RECV', 77], ['ESTABLISHED', 77]]);
});

test('inetLatency: russian ping output (windows)', () => {
  const run = (line) => onPlatform('win32', { outputs: [['ping', `\r\nx\r\n    ${line}\r\n`]] }, async ({ load }) => load('windows/inet-latency.js').inetLatency('8.8.8.8'));
  assert.deepStrictEqual(['Минимальное = 11мсек, Максимальное = 13 мсек, Среднее = 12 мсек', 'Minimum = 11ms, Maximum = 13ms, Average = 12ms'].map(run), [12, 12]);
});

test('npm: linked packages', () => {
  const r = onPlatform('linux', { outputs: [['npm list', '/usr/lib\n├── @a/b@2.0.0 -> ./../@a/b\n├── mytool@1.2.0 -> ./../../src/mytool\n└── npm@11.0.0\n']] }, async ({ load }) => load('npm.js').npm());
  assert.deepStrictEqual(r.map((p) => [p.name, p.version]), [['@a/b', '2.0.0'], ['mytool', '1.2.0'], ['npm', '11.0.0']]);
});

test('get(): boolean filter, brackets in the filter, parameter', async () => {
  const all = await si.networkInterfaces();
  const r = await si.get({ networkInterfaces: 'iface, internal | internal:true' });
  assert.strictEqual(r.networkInterfaces.length, all.filter((n) => n.internal).length);
  assert.deepStrictEqual(await si.get({ networkInterfaces: 'iface | iface:x (USB)' }), { networkInterfaces: [] });
  const load = await si.get({ processLoad: '(node) proc | proc:node' });
  assert.deepStrictEqual(load, { processLoad: [{ proc: 'node' }] });
});

test('vboxInfo: saved and paused machines', () => {
  const vm = (state) => `Name:            vm\nUUID:            1\nState:           ${state}\n`;
  const r = onPlatform('linux', { outputs: [['list vms', ['powered off', 'saved', 'paused', 'running'].map((s) => vm(`${s} (since 2026-01-02T03:04:05.000000000)`)).join('\n')]] }, async ({ load }) => load('vbox-info.js').vboxInfo());
  assert.deepStrictEqual(r.map((v) => [v.running, v.stopped, v.stoppedSince > 0]), [...Array(3).fill([false, '2026-01-02T03:04:05.000000000', true]), [true, '', false]]);
});

test('virtual interface: Hyper-V MAC, GPU of Compute Module 5', async () => {
  assert.strictEqual(require('../dist/common/network.js').testVirtualNic('x', 'x', '00:15:5d:01:02:03'), true);
  const gpu = onPlatform('linux', { files: { '/proc/cpuinfo': 'Hardware : BCM2712\nRevision : c04180\nSerial : 1\n' } }, async ({ load }) => load('common/raspberry.js').getRpiGpu());
  assert.strictEqual(gpu, 'VideoCore VII');
});

(async () => {
  let failed = 0;
  for (const { name, fn } of tests) {
    try {
      const note = await fn();
      console.log(`ok   ${name}${note ? ` - ${note}` : ''}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}\n     ${e.message.split('\n').join('\n     ')}`);
    }
  }
  console.log(`\n${tests.length - failed} / ${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
