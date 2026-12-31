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

  'diskLayout: all physical disks (macOS)': async () => {
    const disk = (id, name, protocol, smart, size) =>
      `   Device Identifier:         ${id}\n   Device / Media Name:       ${name}\n\n   Protocol:                  ${protocol}\n   SMART Status:              ${smart}\n\n   Disk Size:                 30.8 GB (${size} Bytes) (exactly 1 512-Byte-Units)\n`;
    const nvme =
      'NVMExpress:\n\n    Apple SSD Controller:\n\n        APPLE SSD AP4096Z:\n\n          Capacity: 4 TB (4.002.222.325.760 bytes)\n          Model: APPLE SSD AP4096Z\n          BSD Name: disk0\n          S.M.A.R.T. status: Verified\n\n';
    const filesystem = load('filesystem.js', 'darwin', [
      [
        'system_profiler',
        `${nvme}USB:\n\n    USB 3.1 Bus:\n\nPhysical Disks:\n${disk('disk0', 'APPLE SSD AP4096Z', 'Apple Fabric', 'Verified', 4002222325760)}\n${disk('disk4', 'SanDisk 3.2Gen1', 'USB', 'Not Supported', 30765219840)}\n${disk('disk5', 'SanDisk 3.2Gen1', 'USB', 'Not Supported', 30765219840)}`
      ],
      ['| grep SMART', '\ndisk0|   SMART Status:              Verified\n\ndisk4|   SMART Status:              Not Supported\n\ndisk5|   SMART Status:              Not Supported\n']
    ]);
    assert.deepStrictEqual((await filesystem.diskLayout()).map((d) => [d.device, d.type, d.name, d.size, d.smartStatus]), [
      ['disk0', 'NVMe', 'APPLE SSD AP4096Z', 4002222325760, 'Ok'],
      ['disk4', 'USB', 'SanDisk 3.2Gen1', 30765219840, 'not supported'],
      ['disk5', 'USB', 'SanDisk 3.2Gen1', 30765219840, 'not supported']
    ]);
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
