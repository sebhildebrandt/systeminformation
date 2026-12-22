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

test('ioreg block statistics read by key (macOS)', () => {
  const { parseIoregBlockStatistics } = require('../dist/common/darwin.js');
  const stdout = [
    '+-o IOBlockStorageDriver  <class IOBlockStorageDriver>',
    '  |   "Statistics" = {"Bytes (Write)"=5,"Operations (Read)"=7,"Latency Time (Read)"=0,"Bytes (Read)"=9,"Operations (Write)"=3}',
    '  |   "Statistics" = {"Operations (Write)"=1,"Bytes (Read)"=2}'
  ].join('\n');
  const r = parseIoregBlockStatistics(stdout);
  assert.strictEqual(r.length, 2);
  assert.deepStrictEqual([r[0]['Bytes (Read)'], r[0]['Bytes (Write)'], r[0]['Operations (Read)'], r[0]['Operations (Write)']], [9, 5, 7, 3]);
  assert.strictEqual(r[1]['Bytes (Read)'], 2);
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

test('get(): filter value containing ":"', async () => {
  const nic = (await si.networkInterfaces()).find((n) => n.mac && n.mac !== '00:00:00:00:00:00');
  if (!nic) return 'skipped (no interface with MAC)';
  const r = await si.get({ networkInterfaces: `iface, mac | mac:${nic.mac}` });
  assert.ok(r.networkInterfaces.length >= 1);
  assert.ok(r.networkInterfaces.every((n) => n.mac === nic.mac));
});

// HOST_PROC (#777): containers can mount the host's procfs and point the library at it
const withProcFixtures = async (files, fn) => {
  if (process.platform === 'win32') return 'skipped (windows)';
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'si-proc-'));
  const saved = process.env.HOST_PROC;
  try {
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    process.env.HOST_PROC = root;
    return await fn(root);
  } finally {
    if (saved === undefined) delete process.env.HOST_PROC;
    else process.env.HOST_PROC = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
};

test('HOST_PROC: procPath resolves custom proc root, rejects relative paths', () => {
  const { getProcRoot, procPath } = require('../dist/common/files.js');
  const saved = process.env.HOST_PROC;
  try {
    delete process.env.HOST_PROC;
    assert.strictEqual(getProcRoot(), '/proc');
    assert.strictEqual(procPath('stat'), '/proc/stat');
    assert.strictEqual(procPath('/net/route'), '/proc/net/route');
    process.env.HOST_PROC = '/host/proc/';
    assert.strictEqual(getProcRoot(), '/host/proc');
    assert.strictEqual(procPath('meminfo'), '/host/proc/meminfo');
    process.env.HOST_PROC = '  /mnt/host/proc//  ';
    assert.strictEqual(procPath('/cpuinfo'), '/mnt/host/proc/cpuinfo');
    process.env.HOST_PROC = 'host/proc';
    assert.strictEqual(procPath('stat'), '/proc/stat');
  } finally {
    if (saved === undefined) delete process.env.HOST_PROC;
    else process.env.HOST_PROC = saved;
  }
});

test('HOST_PROC: readProcStats reads stat and pid stats from the custom root', async () => {
  const { readProcStats } = require('../dist/common/files.js');
  return withProcFixtures(
    {
      stat: 'cpu  10 0 5 85 0 0 0 0 0 0\ncpu0 5 0 2 43 0 0 0 0 0 0\n',
      '4242/stat': '4242 (node) S 1 2 3 4 5 6 7 8 9 10 11 12\n'
    },
    async () => {
      const r = await readProcStats([4242, '', '1/../2']);
      assert.strictEqual(r.all, 'cpu  10 0 5 85 0 0 0 0 0 0');
      assert.deepStrictEqual(r.procs, ['4242 (node) S 1 2 3 4 5 6 7 8 9 10 11 12']);
    }
  );
});

test('HOST_PROC: mem() reads meminfo and zfs arcstats from the custom root (linux)', async () => {
  const { mem } = require('../dist/linux/mem.js');
  const kb = 1024;
  const meminfo = [
    'MemTotal:        2048000 kB',
    'MemFree:          512000 kB',
    'MemAvailable:    1024000 kB',
    'Buffers:           10000 kB',
    'Cached:           200000 kB',
    'Slab:              40000 kB',
    'SReclaimable:      30000 kB',
    'SwapTotal:       1048576 kB',
    'SwapFree:         524288 kB',
    'Writeback:            16 kB',
    'Dirty:                32 kB',
    ''
  ].join('\n');
  const arcstats = ['size 9 80000000', 'c_min 9 10000000', ''].join('\n');
  return withProcFixtures({ meminfo, 'spl/kstat/zfs/arcstats': arcstats, vmstat: 'pswpin 11\npswpout 22\n' }, async () => {
    const r = await mem();
    assert.strictEqual(r.total, 2048000 * kb);
    assert.strictEqual(r.free, 512000 * kb);
    assert.strictEqual(r.used, 1536000 * kb);
    // MemAvailable plus the part of the ZFS ARC above c_min
    assert.strictEqual(r.available, 1024000 * kb + 70000000);
    assert.strictEqual(r.active, r.total - r.available);
    assert.strictEqual(r.buffcache, 250000 * kb);
    assert.strictEqual(r.swaptotal, 1048576 * kb);
    assert.strictEqual(r.swapused, 524288 * kb);
    assert.strictEqual(r.writeback, 16 * kb);
    assert.strictEqual(r.dirty, 32 * kb);
  });
});

test('HOST_PROC: fsOpenFiles() reads file-nr from the custom root (linux)', async () => {
  const { fsOpenFiles } = require('../dist/linux/fs-open-files.js');
  return withProcFixtures({ 'sys/fs/file-nr': '1234\t0\t56789\n' }, async () => {
    const r = await fsOpenFiles();
    assert.deepStrictEqual([r.allocated, r.available, r.max], [1234, 55555, 56789]);
  });
});

test('HOST_PROC: keyboard() and mouse() read input devices from the custom root (linux)', async () => {
  const { keyboard } = require('../dist/linux/keyboard.js');
  const { mouse } = require('../dist/linux/mouse.js');
  const devices = [
    'I: Bus=0003 Vendor=046d Product=c52b Version=0111',
    'N: Name="USB Keyboard"',
    'U: Uniq=kb-serial',
    'H: Handlers=sysrq kbd leds event5',
    'B: PROP=0',
    'B: EV=120013',
    '',
    'I: Bus=0003 Vendor=046d Product=c077 Version=0111',
    'N: Name="Gaming Mouse"',
    'U: Uniq=mouse-serial',
    'H: Handlers=mouse0 event6',
    'B: PROP=0',
    'B: EV=17',
    ''
  ].join('\n');
  return withProcFixtures({ 'bus/input/devices': devices }, async () => {
    const kb = await keyboard();
    const ms = await mouse();
    assert.deepStrictEqual(kb, [{ name: 'USB Keyboard', vendor: '046d', model: 'c52b', serial: 'kb-serial', connection: 'usb' }]);
    assert.deepStrictEqual(ms, [{ name: 'Gaming Mouse', type: 'Mouse', vendor: '046d', model: 'c077', serial: 'mouse-serial', connection: 'usb' }]);
  });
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
