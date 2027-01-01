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
  };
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
