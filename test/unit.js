// Host independent checks against fixed sample output
const assert = require('assert');
const path = require('path');

const lib = path.join(__dirname, '..', 'lib');

// loads a module for the given platform, every command returns the output of the first match
const load = (file, platform, outputs) => {
  Object.keys(require.cache)
    .filter((key) => key.startsWith(lib))
    .forEach((key) => delete require.cache[key]);
  Object.defineProperty(process, 'platform', { value: platform });
  const util = require(path.join(lib, 'util.js'));
  const output = (cmd) => (outputs.find((item) => cmd.indexOf(item[0]) >= 0) || ['', ''])[1];
  util.execCwd = (cmd, options, callback) => {
    // apply the grep of the command, it must not drop needed lines
    const grep = cmd.match(/grep -iE "([^"]+)"/);
    const lines = output(cmd).split('\n');
    const stdout = (grep ? lines.filter((line) => new RegExp(grep[1], 'i').test(line)) : lines).join('\n');
    (typeof options === 'function' ? options : callback)(null, stdout, '');
    return { on: () => {} };
  };
  util.execSyncCwd = output;
  util.execFileSyncCwd = (file, args) => output([file].concat(args).join(' '));
  util.powerShell = (cmd) => Promise.resolve(output(cmd));
  return require(path.join(lib, file));
};

const tests = {
  'parseDmiSize: decimal and binary (dmidecode >= 3.7) unit names': () => {
    const util = load('util.js', 'linux', []);
    assert.deepStrictEqual(['32 GB', '32 GiB', '1536 MB', '512 kB', '64 bytes', 'No Module Installed', ''].map(util.parseDmiSize), [
      34359738368, 34359738368, 1610612736, 524288, 64, 0, 0
    ]);
  },

  'system: placeholders (windows)': async () => {
    const system = load('system.js', 'win32', [
      ['Win32_ComputerSystemProduct', 'Name : LattePanda Sigma\r\nVendor : LattePanda\r\nVersion : Default string\r\nIdentifyingNumber : Default string\r\nUUID : 0300'],
      ['MS_Systeminformation', 'systemsku : Default string\r\n']
    ]);
    const s = await system.system();
    assert.deepStrictEqual([s.manufacturer, s.model, s.version, s.serial, s.sku], ['LattePanda', 'LattePanda Sigma', '', '-', '-']);
  },

  'system, bios: placeholders, date (linux)': async () => {
    const system = load('system.js', 'linux', [
      ['dmidecode -t system', 'System Information\n\tManufacturer: QEMU\n\tProduct Name: Standard PC\n\tVersion: 1\n\tSerial Number: Not Specified\n\tSKU Number: Not Specified\n'],
      ['dmidecode -t bios', 'BIOS Information\n\tVendor: X\n\tRelease Date: 06/13/2023\n\tPlatform Firmware Revision: 5.17\n']
    ]);
    const s = await system.system();
    assert.deepStrictEqual([s.manufacturer, s.serial, s.sku], ['QEMU', '-', '-']);
    const bios = await system.bios();
    assert.deepStrictEqual([bios.releaseDate, bios.revision], ['2023-06-13', '5.17']);
  },

  'memLayout: ecc, placeholders (linux)': async () => {
    const device = (width) =>
      `Memory Device\n\tTotal Width: ${width} bits\n\tData Width: 64 bits\n\tSize: 32 GiB\n\tForm Factor: Unknown\n\tType: DDR5\n\tManufacturer: Not Specified\n\tSerial Number: Not Specified\n\tPart Number: Not Specified\n`;
    const layout = await load('memory.js', 'linux', [['dmidecode -t memory', device(72) + device(64)]]).memLayout();
    assert.deepStrictEqual(layout.map((m) => [m.size, m.ecc]), [[34359738368, true], [34359738368, false]]);
    assert.deepStrictEqual([layout[0].formFactor, layout[0].manufacturer, layout[0].serialNum, layout[0].partNum], ['', '', '', '']);
  },

  'memLayout: formFactor (windows)': async () => {
    const device = (formFactor) => `Capacity : 4294967296\r\nSMBIOSMemoryType : 35\r\nFormFactor : ${formFactor}\r\nTag : Physical Memory 0\r\n`;
    const layout = await load('memory.js', 'win32', [['Win32_PhysicalMemory', `\r\n\r\n${device(0)}\r\n${device(12)}\r\n`]]).memLayout();
    assert.deepStrictEqual(layout.map((m) => m.formFactor), ['', 'SODIMM']);
  },

  'plistParser: empty values, data, date': () => {
    const util = load('util.js', 'darwin', []);
    const parse = (value) =>
      util.plistParser(`<plist version="1.0">\n<array>\n<dict>\n<key>a</key>\n<string>x</string>\n<key>b</key>\n${value}\n<key>c</key>\n<string>z</string>\n</dict>\n</array>\n</plist>`);
    [
      ['<string></string>', ''],
      ['<string/>', ''],
      ['<dict/>', {}],
      ['<dict></dict>', {}],
      ['<array/>', []],
      ['<array>\n</array>', []],
      ['<data>QUJD</data>', 'QUJD'],
      ['<date>2026-12-31T08:00:00Z</date>', '2026-12-31T08:00:00Z'],
      ['<dict><key>q</key><dict></dict><key>r</key><integer>1</integer></dict>', { q: {}, r: 1 }]
    ].forEach((item) => assert.deepStrictEqual(parse(item[0]), [{ a: 'x', b: item[1], c: 'z' }], item[0]));
  },

  'usb: nested values, blanks, removable (macOS)': async () => {
    const node = (name, props) => `  | +-o ${name}  <class IOUSBHostDevice, id 0x1, registered>\n  | | {\n${props.map((prop) => `  | |   ${prop}\n`).join('')}  | | }\n  | | \n`;
    const usb = load('usb.js', 'darwin', [
      [
        'ioreg',
        '+-o Root  <class IORegistryEntry, id 0x100000100, retain 45>\n' +
          node('Root Hub@14000000', ['"USB Product Name" = "Root Hub"', '"Built-In" = Yes', '"non-removable" = "yes"', '"USB Address" = 1']) +
          node(' SanDisk 3.2Gen1@02220000', ['"USB Address" = 3', '"non-removable" = "no"', '"kUSBSerialNumberString" = "a=b"', '"kUSBProductString" = " SanDisk 3.2Gen1"', '"kUSBVendorString" = " USB"']) +
          node('USB 2.0 BILLBOARD@02112000', ['"kUSBProductString" = "USB 2.0 BILLBOARD     "', '"Entitlement" = {"Name"="com.apple.usb","AllowUnlocked"=Yes}', '"Signature" = <>', '"USB Address" = 7'])
      ]
    ]);
    assert.deepStrictEqual((await usb.usb()).map((d) => [d.id, d.name, d.vendor, d.type, d.removable, d.serialNumber]), [
      [1, 'Root Hub', null, 'Hub', false, null],
      [3, 'SanDisk 3.2Gen1', 'USB', 'Storage', true, 'a=b'],
      [7, 'USB 2.0 BILLBOARD', null, '', true, null]
    ]);
  },

  'diskLayout: all physical disks (macOS)': async () => {
    const disk = (id, name, protocol, smart, size) =>
      `   Device Identifier:         ${id}\n   Device / Media Name:       ${name}\n\n   Protocol:                  ${protocol}\n   SMART Status:              ${smart}\n\n   Disk Size:                 30.8 GB (${size} Bytes) (exactly 1 512-Byte-Units)\n`;
    const nvme =
      'NVMExpress:\n\n    Apple SSD Controller:\n\n        APPLE SSD AP4096Z:\n\n          Capacity: 4 TB (4.002.222.325.760 bytes)\n          Model: APPLE SSD AP4096Z\n          BSD Name: disk0\n          S.M.A.R.T. status: Verified\n\n';
    // hub with two equal sticks, the second one without serial number
    const usb =
      'USB Disks:\n+-o USB3.0 Hub@02200000  <class IOUSBHostDevice, id 0x1, registered>\n  | | +-o  SanDisk 3.2Gen1@02220000  <class IOUSBHostDevice, id 0x2, registered>\n  | |   |   "kUSBSerialNumberString" = "SERIAL1"\n  | |   |   "BSD Name" = "disk4"\n  | |   |   "BSD Name" = "disk4s1"\n  |   +-o  SanDisk 3.2Gen1@02240000  <class IOUSBHostDevice, id 0x3, registered>\n  |     |   "BSD Name" = "disk5"\n';
    const diskLayout = (smart, smartctl) =>
      load('filesystem.js', 'darwin', [
        [
          'system_profiler',
          `${nvme}${usb}Physical Disks:\n${disk('disk0', 'APPLE SSD AP4096Z', 'Apple Fabric', smart, 4002222325760)}\n${disk('disk4', 'SanDisk 3.2Gen1', 'USB', 'Not Supported', 30765219840)}\n${disk('disk5', 'SanDisk 3.2Gen1', 'USB', 'Not Supported', 30765219840)}`
        ],
        ['smartctl', smartctl]
      ]).diskLayout();
    assert.deepStrictEqual((await diskLayout('Verified', ',,')).map((d) => [d.device, d.type, d.name, d.size, d.smartStatus, d.serialNum]), [
      ['disk0', 'NVMe', 'APPLE SSD AP4096Z', 4002222325760, 'Ok', ''],
      ['disk4', 'USB', 'SanDisk 3.2Gen1', 30765219840, 'not supported', 'SERIAL1'],
      ['disk5', 'USB', 'SanDisk 3.2Gen1', 30765219840, 'not supported', '']
    ]);
    assert.strictEqual((await diskLayout('Failing', ''))[0].smartStatus, 'Predicted Failure');
    const smartctl = (id, status) => JSON.stringify(Object.assign({ smartctl: { argv: ['smartctl', '-a', '-j', id] } }, status));
    const disks = await diskLayout('Verified', [smartctl('disk0', { smart_status: { passed: false }, temperature: { current: 38 } }), smartctl('disk4'), smartctl('disk5')].join());
    assert.deepStrictEqual(disks.map((d) => [d.smartStatus, d.temperature]), [['Predicted Failure', 38], ['not supported', null], ['not supported', null]]);
  },

  'processLoad: names with spaces, long names': async () => {
    const run = (platform, lines, names) => {
      const processes = load('processes.js', platform, []);
      require(path.join(lib, 'util.js')).execSafe = () => Promise.resolve(`  PID  PPID %CPU %MEM COMMAND\n${lines}`);
      return processes.processLoad(names).then((list) => list.map((p) => [p.proc, p.pids]));
    };
    const linux = ' 5 2 0.0 0.0 kworker/0:1-events\n 7 1 0.0 0.1 postgres_export\n 8 1 0.0 0.1 Web Content\n 9 1 0.0 0.0 node <defunct>\n';
    assert.deepStrictEqual(await run('linux', linux, 'postgres_exporter,web content,nope'), [['postgres_exporter', [7]], ['web content', [8]], ['nope', []]]);
    assert.deepStrictEqual(await run('linux', linux, '*'), [['kworker', [5]], ['postgres_export', [7]], ['Web Content', [8]], ['node', [9]]]);
    const darwin = ' 5 1 0.0 0.0 /Library/Application Support/Foo Bar.app/Contents/MacOS/Foo Bar\n';
    assert.deepStrictEqual(await run('darwin', darwin, 'foo bar'), [['foo bar', [5]]]);
    assert.deepStrictEqual(await run('darwin', darwin, '*'), [['Foo Bar', [5]]]);
  },

  'default route: without gateway, multipath, metric': async () => {
    const os = require('os');
    const orig = os.networkInterfaces;
    try {
      os.networkInterfaces = () => ({});
      const iface = (route) => load('network.js', 'linux', [['ip route', `${route}\n10.0.0.0/24 dev eth9 proto kernel scope link\n`]]).getDefaultNetworkInterface();
      assert.deepStrictEqual(
        [
          'default via 1.1.1.1 dev eth0 proto dhcp metric 100',
          'default dev ppp0 scope link',
          'none default dev venet0 scope link',
          'default proto static metric 100 \n\tnexthop via 1.1.1.1 dev eth1 weight 1 \n\tnexthop via 2.2.2.1 dev eth2 weight 1 ',
          'blackhole 10.1.0.0/16'
        ].map(iface),
        ['eth0', 'ppp0', 'venet0', 'eth1', '']
      );
      os.networkInterfaces = () => ({ LAN: [{ address: '192.168.1.10', internal: false }], WLAN: [{ address: '192.168.2.20', internal: false }] });
      const row = (gateway, ip, metric) => `   0.0.0.0   0.0.0.0   ${gateway}   ${ip}   ${metric}\r\n`;
      const network = load('network.js', 'win32', [['netstat -r', row('192.168.1.1', '192.168.1.10', 25) + row('192.168.2.1', '192.168.2.20', 50)]]);
      assert.deepStrictEqual([network.getDefaultNetworkInterface(), await network.networkGatewayDefault()], ['LAN', '192.168.1.1']);
    } finally {
      os.networkInterfaces = orig;
    }
  },

  'battery: designed capacity from energy values, low battery is discharging': async () => {
    const fs = require('fs');
    const orig = { existsSync: fs.existsSync, readFile: fs.readFile };
    const uevent = 'POWER_SUPPLY_STATUS=Discharging\nPOWER_SUPPLY_VOLTAGE_NOW=12000000\nPOWER_SUPPLY_ENERGY_FULL_DESIGN=50000000\nPOWER_SUPPLY_ENERGY_FULL=43210000\n';
    try {
      const battery = load('battery.js', 'linux', []);
      fs.existsSync = (file) => file.indexOf('BAT0') >= 0;
      fs.readFile = (file, callback) => callback(null, uevent);
      const b = await battery();
      assert.deepStrictEqual([b.designedCapacity, b.maxCapacity], [50000, 43210]);
    } finally {
      Object.assign(fs, orig);
    }
    const charging = [];
    for (const status of [1, 2, 4, 5, 6, 8]) {
      const battery = load('battery.js', 'win32', [['Win32_Battery', `\r\n\r\nBatteryStatus : ${status}\r\nEstimatedChargeRemaining : 40\r\nDeviceID : X\r\n\r\n`]]);
      charging.push((await battery()).isCharging);
    }
    assert.deepStrictEqual(charging, [false, true, false, false, true, true]);
  },

  'fsSize: rw of container root and zfs (linux)': async () => {
    const mounts = ['overlay / overlay rw,relatime 0 0', '/dev/vda1 /etc/hosts ext4 rw,relatime 0 0', 'rpool/data /my\\040data zfs rw,xattr 0 0', '/dev/vdb1 /ro ext4 ro,errors=remount-rw 0 0'];
    const df = 'Filesystem Type 1024-blocks Used Available Capacity Mounted on\noverlay overlay 4 2 2 50% /\n/dev/vda1 ext4 4 2 2 50% /etc/hosts\nrpool/data zfs 4 2 2 50% /my data\n/dev/vdb1 ext4 4 2 2 50% /ro\n';
    const fs = await load('filesystem.js', 'linux', [['/proc/mounts', mounts.join('\n')], ['df -', df]]).fsSize();
    assert.deepStrictEqual(fs.map((f) => [f.mount, f.rw]), [['/', true], ['/etc/hosts', true], ['/my data', true], ['/ro', false]]);
  },

  'wifiInterfaces: localized service name (macOS)': async () => {
    const service = (name, hardware, iface) => `    ${name}:\n\n      Type: ${hardware}\n      Hardware: ${hardware}\n      BSD Device Name: ${iface}\n      Ethernet:\n          MAC Address: aa:bb:cc:00:00:0${iface.slice(-1)}\n      Service Order: 1\n\n`;
    const wifi = load('wifi.js', 'darwin', [['SPNetworkDataType', `Network:\n\n${service('LAN', 'Ethernet', 'en5')}${service('WLAN', 'AirPort', 'en0')}${service('VPN', 'PPP', 'en7')}`]]);
    assert.deepStrictEqual(await wifi.wifiInterfaces(), [{ id: 'WLAN', iface: 'en0', model: 'AirPort', vendor: '', mac: 'aa:bb:cc:00:00:00' }]);
  },

  'wifiNetworks, wifiConnections: 6 GHz, SSID with ":"': async () => {
    const mac = JSON.stringify({ SPAirPortDataType: [{ spairport_airport_interfaces: [{ spairport_airport_other_local_wireless_networks: ['149 (6GHz, 80MHz)', '149 (5GHz, 80MHz)'].map((c) => ({ _name: 'A', spairport_network_channel: c })) }] }] });
    const wifi = load('wifi.js', 'darwin', [['SPAirPortDataType -json', mac]]);
    assert.deepStrictEqual((await Promise.all([wifi.wifiNetworks(), wifi.wifiNetworks()])).map((list) => list.map((w) => w.frequency)), [[6695, 5745], [6695, 5745]]);
    const netsh = ['x', '', 'SSID 1 : a:b', ' Network type : Infrastructure', ' Authentication : WPA3', ' Encryption : CCMP', ' BSSID 1 : aa:bb:cc:dd:ee:ff', ' Signal : 80%', ' Radio type : 802.11ax', ' Band : 6 GHz', ' Channel : 37', ' Basic rates : 6'];
    const win = await load('wifi.js', 'win32', [['netsh', netsh.join(require('os').EOL)]]).wifiNetworks();
    assert.deepStrictEqual(win.map((w) => [w.ssid, w.channel, w.frequency]), [['a:b', 37, 6135]]);
  },

  'cpu, cpuCache: cache sizes, core counts (linux)': async () => {
    const os = require('os');
    const cpus = os.cpus;
    const run = async (count, lscpu) => {
      os.cpus = () => Array(count).fill({ model: 'X', speed: 1000 });
      const cpu = load('cpu.js', 'linux', [['lscpu', lscpu + 'L2 cache: 2.5 MiB (8 instances)\n']]);
      const c = await cpu.cpu();
      return [c.physicalCores, c.performanceCores, c.efficiencyCores, c.cache.l2, (await cpu.cpuCache()).l2];
    };
    const block = (threads, cores, sockets) => `Thread(s) per core: ${threads}\nCore(s) per socket: ${cores}\nSocket(s): ${sockets}\n`;
    try {
      assert.deepStrictEqual(await run(128, block(4, 16, 2)), [32, 32, 0, 2621440, 2621440]);
      assert.deepStrictEqual((await run(8, block(1, 4, 1) + block(1, 2, 2))).slice(0, 3), [8, 8, 0]);
      assert.deepStrictEqual((await run(24, block(2, 16, 1))).slice(0, 3), [16, 8, 8]);
    } finally {
      os.cpus = cpus;
    }
  },

  'processes: ":" in arguments and process titles': async () => {
    const line = (command) => `    5     1    0.0    0.1    20       1000        500     0    00:05     S     ?      root        ${command}\n`;
    const head = '  PID  PPID   %CPU   %MEM   PRI        VSZ        RSS    NI  ELAPSED     S    TT      USER        COMMAND\n';
    const r = await load('processes.js', 'darwin', [['ps ', head + line('dbus-daemon --system --address=systemd:') + line('nginx: master process /usr/sbin/nginx')]]).processes();
    assert.deepStrictEqual(r.list.map((p) => [p.command, p.params]), [['dbus-daemon', '--system --address=systemd:'], ['nginx', '']]);
  },

  'printer: default printer, model (linux)': async () => {
    const conf = '# CUPS v2.4.2\n<DefaultPrinter HP>\nPrinterId 1\nInfo HP Laser\n</DefaultPrinter>\n<Printer Brother>\nPrinterId 2\nInfo Brother\n</Printer>\n';
    const r = await load('printer.js', 'linux', [['printers.conf', conf]]).printer();
    assert.deepStrictEqual(r.map((p) => [p.name, p.model, p.default]), [['HP Laser', 'HP', true], ['Brother', 'Brother', false]]);
  },

  'services: special characters never reach PowerShell (windows)': async () => {
    const service = (name) => `Name      : ${name}\r\nCaption   : SQL\r\nStarted   : True\r\nStartMode : Auto\r\nProcessId : 7\r\n`;
    const processes = load('processes.js', 'win32', [['Win32_Service', `${service('MSSQL$SQLEXPRESS')}\r\n${service('Spooler')}`]]);
    const util = require(path.join(lib, 'util.js'));
    const cmds = [];
    const powerShell = util.powerShell;
    util.powerShell = (cmd) => cmds.push(cmd) && powerShell(cmd);
    const r = await processes.services("MSSQL$SQLEXPRESS, x'$(calc)");
    assert.deepStrictEqual(r.map((s) => [s.name, s.running]), [['mssql$sqlexpress', true], ["x'$(calc)", false]]);
    await processes.services('spooler');
    assert.strictEqual(cmds[0], 'Get-CimInstance Win32_Service | select Name,Caption,Started,StartMode,ProcessId | fl');
    assert.ok(cmds[1].indexOf("Name='spooler'") > 0);
    assert.deepStrictEqual((await processes.services('"spooler"')).map((s) => [s.name, s.running]), [['spooler', true]]);
  },

  'users, diskLayout: several sessions, equal serial numbers (windows)': async () => {
    const user = (name, id) => `user      : ${name}\r\ndomain    : PC\r\nsessionid : ${id}\r\n\r\n`;
    const r = await load('users.js', 'win32', [['Win32_LogonSession', `#-#-#-##-#-#-#\r\n\r\n${user('anna', 1)}${user('anna', 1)}${user('ben', 2)}#-#-#-#`]]).users();
    assert.deepStrictEqual(r.map((u) => [u.user, u.tty]), [['anna', '1'], ['ben', '2']]);
    const query = ' USERNAME              SESSIONNAME        ID  STATE   IDLE TIME  LOGON TIME\r\n>anna                  console             1  Active      none   1/2/2027 8:00 AM\r\n anna                  rdp-tcp#3           2  Active          .   1/2/2027 9:00 AM\r\n anna                                      3  Disc            .   1/2/2027 9:00 AM\r\n';
    const same = await load('users.js', 'win32', [['Win32_LogonSession', `#-#-#-##-#-#-#\r\n\r\n${user('anna', 1)}${user('anna', 2)}${user('anna', 3)}#-#-#-#\r\n${query}`]]).users();
    assert.deepStrictEqual(same.map((u) => u.tty), ['console', 'rdp-tcp#3', '3']);
    const drive = (i) => `Caption : Disk ${i}\r\nSize : 1000\r\nDeviceId : \\\\.\\PHYSICALDRIVE${i}\r\nSerialNumber : S\r\n`;
    const physical = (i, bus) => `DeviceId : ${i}\r\nBusType : ${bus}\r\nMediaType : SSD\r\nFriendlyName : x\r\nSerialNumber : S\r\nSize : 1000\r\n`;
    const disks = await load('filesystem.js', 'win32', [['Win32_DiskDrive', `${drive(0)}\r\n${drive(1)}`], ['Get-PhysicalDisk', `${physical(1, 'USB')}\r\n${physical(0, 'NVMe')}`]]).diskLayout();
    assert.deepStrictEqual(disks.map((d) => [d.device, d.interfaceType]), [['\\\\.\\PHYSICALDRIVE0', 'NVMe'], ['\\\\.\\PHYSICALDRIVE1', 'USB']]);
  },

  'networkConnections: ss states and process names (linux)': async () => {
    const row = (state, users) => `tcp   ${state} 0      0      10.0.0.2:22      10.0.0.9:5000 ${users}\n`;
    const network = load('network.js', 'linux', [['ss -tunap', row('FIN-WAIT-1', '') + row('CLOSE-WAIT', 'users:(("Web Content",pid=12,fd=3))')]]);
    assert.deepStrictEqual((await network.networkConnections()).map((c) => [c.state, c.process, c.pid]), [['FIN_WAIT1', '', null], ['CLOSE_WAIT', 'Web Content', 12]]);
  },

  'networkInterfaces: global address before link local (linux, windows)': async () => {
    const os = require('os');
    const networkInterfaces = os.networkInterfaces;
    const address = (family, value) => ({ address: value, netmask: 'm', family, mac: 'aa:bb:cc:dd:ee:ff', internal: false });
    os.networkInterfaces = () => ({ eth0: [address('IPv4', '169.254.1.1'), address('IPv4', '10.0.0.2'), address('IPv4', '169.254.1.2'), address('IPv6', 'fe80::1'), address('IPv6', '2001:db8::1')] });
    try {
      for (const platform of ['linux', 'win32']) {
        const r = await load('network.js', platform, []).networkInterfaces();
        assert.deepStrictEqual([].concat(r).map((n) => [n.ip4, n.ip6]), [['10.0.0.2', '2001:db8::1']], platform);
      }
    } finally {
      os.networkInterfaces = networkInterfaces;
    }
  },

  'osInfo: sysctl output of OpenBSD and NetBSD': async () => {
    for (const sep of [': ', '=', ' = ']) {
      const r = await load('osinfo.js', 'openbsd', [['sysctl kern.ostype', `kern.ostype${sep}OpenBSD\nkern.osrelease${sep}7.6\n`]]).osInfo();
      assert.deepStrictEqual([r.distro, r.release], ['OpenBSD', '7.6'], sep);
    }
  },

  'vboxInfo: saved machines': async () => {
    const r = await load('virtualbox.js', 'linux', [['list vms', ['Name:            vm', 'State:           saved (since 2026-01-02T03:04:05.000000000)', ''].join(require('os').EOL)]]).vboxInfo();
    assert.deepStrictEqual(r.map((v) => [v.running, v.stopped, v.stoppedSince > 0]), [[false, '2026-01-02T03:04:05.000000000', true]]);
  },

  'get(): boolean filter, brackets in the filter': async () => {
    const si = load('index.js', 'linux', []);
    si.networkInterfaces = () => Promise.resolve([{ iface: 'lo', internal: true }, { iface: 'eth0', internal: false }]);
    assert.deepStrictEqual(await si.get({ networkInterfaces: 'iface, internal | internal:true' }), { networkInterfaces: [{ iface: 'lo', internal: true }] });
    assert.deepStrictEqual(await si.get({ networkInterfaces: '(x) iface | iface:x (USB)' }), { networkInterfaces: [] });
  },

  'fsStats: no negative rates after unmount (linux)': async () => {
    const now = Date.now;
    let time = now();
    const stats = ['/proc/diskstats', ''];
    const filesystem = load('filesystem.js', 'linux', [['lsblk', 'sda1 ext4 /\n'], stats]);
    const run = (sectors) => {
      time += 1000;
      stats[1] = `8 1 sda1 1 0 ${sectors} 0 1 0 ${sectors} 0\n`;
      return filesystem.fsStats();
    };
    try {
      Date.now = () => time;
      const rates = [await run(100), await run(50), await run(60)].map((s) => [s.rx_sec, s.wx_sec, s.tx_sec]);
      assert.deepStrictEqual(rates, [[null, null, null], [null, null, null], [5120, 5120, 10240]]);
    } finally {
      Date.now = now;
    }
  },

  'blockDevices: disk1 is not the parent of disk10 (macOS)': async () => {
    const info = (id, whole) =>
      `   Device Identifier:         ${id}\n   Device Node:               /dev/${id}\n   Whole:                     ${whole}\n   Device / Media Name:       ${id}\n${whole === 'No' ? '   Partition Type:            Apple_APFS\n' : ''}`;
    const ids = [['disk10', 'Yes'], ['disk1', 'Yes'], ['disk10s1', 'No'], ['disk1s1', 'No']];
    const r = await load('filesystem.js', 'darwin', [['diskutil', `${ids.map((d) => info(d[0], d[1])).join('**********\n\n')}**********\n\n`]]).blockDevices();
    assert.deepStrictEqual(r.map((d) => [d.name, d.device]).sort(), [['/dev/disk1', '/dev/disk1'], ['/dev/disk10', '/dev/disk10'], ['/dev/disk10s1', '/dev/disk10'], ['/dev/disk1s1', '/dev/disk1']]);
  },

  'diskLayout: no zvols and eMMC boot partitions (linux)': async () => {
    const disk = (name) => ({ name, path: `/dev/${name}`, type: 'disk', size: 1000, model: null, mountpoint: null, label: null, fstype: null, parttype: null, 'disc-max': 1 });
    const lsblk = JSON.stringify({ blockdevices: ['vda', 'mmcblk0', 'mmcblk0boot0', 'zd16'].map(disk) });
    const r = await load('filesystem.js', 'linux', [['lsblk', lsblk]]).diskLayout();
    assert.deepStrictEqual(r.map((d) => d.device), ['/dev/vda', '/dev/mmcblk0']);
  },

  'wifiConnections: active access point, 6 GHz frequency (linux)': async () => {
    const ap = (active, bssid, chan, freq) => `ACTIVE:${active}\nSSID:Home\nBSSID:${bssid}\nMODE:Infra\nCHAN:${chan}\nFREQ:${freq} MHz\nSIGNAL:60\nSECURITY:WPA3\n`;
    const wifi = load('wifi.js', 'linux', [
      ['wifi list', ap('no', 'AA:00:00:00:00:01', 36, 5180) + ap('yes', 'AA:00:00:00:00:02', 5, 5975)],
      ['device show wlan0', 'GENERAL.DEVICE:wlan0\nGENERAL.CONNECTION:Home\n'],
      ['iw dev', 'phy#0\n\tInterface wlan0\n\t\tifindex 3\n\t\taddr aa:bb:cc:dd:ee:ff\n']
    ]);
    assert.deepStrictEqual((await wifi.wifiConnections()).map((w) => [w.bssid, w.channel, w.frequency]), [['aa:00:00:00:00:02', 5, 5975]]);
  },

  'time: zone name with TZ set': () => {
    const TZ = process.env.TZ;
    const osinfo = load('osinfo.js', 'linux', [['date', ['EST', '-0500', '/etc/localtime -> /usr/share/zoneinfo/X/Y', ''].join(require('os').EOL)]]);
    try {
      delete process.env.TZ;
      assert.strictEqual(osinfo.time().timezoneName, 'X/Y');
      for (const zone of ['America/New_York', 'UTC0']) {
        process.env.TZ = zone;
        assert.strictEqual(osinfo.time().timezoneName, Intl.DateTimeFormat().resolvedOptions().timeZone || '', zone);
      }
    } finally {
      delete process.env.TZ;
      if (TZ !== undefined) {
        process.env.TZ = TZ;
      }
    }
  },

  'inetLatency: russian ping output (windows)': async () => {
    const internet = load('internet.js', 'win32', []);
    for (const line of ['Минимальное = 11мсек, Максимальное = 13 мсек, Среднее = 12 мсек', 'Minimum = 11ms, Maximum = 13ms, Average = 12ms']) {
      require(path.join(lib, 'util.js')).execSafe = () => Promise.resolve(`\r\nx\r\n    ${line}\r\n`);
      assert.strictEqual(await internet.inetLatency('8.8.8.8'), 12);
    }
  },

  'battery: finishing charge, unknown remaining time (macOS)': async () => {
    const run = (state) =>
      load('battery.js', 'darwin', [['ioreg', `"AppleRawMaxCapacity" = 5000\n"AppleRawCurrentCapacity" = 4900\n"TimeRemaining" = 65535\n -InternalBattery-0 (id=1)\t99%; ${state}; 0:10 remaining present: true\n`]])();
    const r = [await run('finishing charge'), await run('discharging')];
    assert.deepStrictEqual(r.map((b) => [b.isCharging, b.acConnected, b.timeRemaining]), [[true, true, null], [false, false, null]]);
  },

  'networkConnections: CLOSED and SYN_RCVD (macOS)': async () => {
    const header = 'Active Internet connections (including servers)\nProto Recv-Q Send-Q  Local Address          Foreign Address        (state)      rhiwat  shiwat    pid   epid\n';
    const row = (state) => `tcp4       0      0  10.0.0.2.22     10.0.0.9.5000   ${state}   131072  131072   77   0\n`;
    const r = await load('network.js', 'darwin', [['netstat', header + ['CLOSED', 'SYN_RCVD', 'ESTABLISHED'].map(row).join('')], ['ps ', '77 sshd\n']]).networkConnections();
    assert.deepStrictEqual(r.map((c) => [c.state, c.pid]), [['CLOSED', 77], ['SYN_RECV', 77], ['ESTABLISHED', 77]]);
  },

  'users: uid instead of name in who (uutils)': async () => {
    const users = load('users.js', 'linux', [
      ['who --ips', "error: unexpected argument '--ips' found\n---\n"],
      ['who; echo', '1000     tty2         2026-12-30 10:27\n---\n'],
      ['getent passwd 1000', 'jane:x:1000:1000::/home/jane:/bin/bash\n']
    ]);
    assert.deepStrictEqual((await users.users()).map((u) => [u.user, u.tty]), [['jane', 'tty2']]);
  }
};

(async () => {
  let failed = 0;
  for (const name of Object.keys(tests)) {
    try {
      await tests[name]();
      console.log(`ok   ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}\n${e.message}`);
    }
  }
  console.log(`\n${Object.keys(tests).length - failed} / ${Object.keys(tests).length} passed`);
  process.exit(failed ? 1 : 0);
})();
