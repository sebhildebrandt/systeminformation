'use strict';
// ==================================================================================
// testAll.js
// ----------------------------------------------------------------------------------
// Runs every exported function and reports PASS / FAIL / SKIP.
// A function fails if it throws, rejects, hangs (timeout) or triggers an
// uncaughtException / unhandledRejection while running. Exits non-zero on any fail.
//
//   node test/testAll.js            run all
//   node test/testAll.js cpu mem    run only the named functions
// ==================================================================================

const si = require('../lib/index');

const DEFAULT_TIMEOUT = 60000;
const SLOW_TIMEOUT = 150000;

// functions needing specific args (everything else is called with none)
const ARGS = {
  versions: ['*'],
  get: [{ cpu: '*', mem: 'total, free' }],
  services: ['*'],
  processLoad: ['*'],
  inetChecksite: ['https://www.google.com'],
  inetLatency: ['8.8.8.8'],
  dockerContainerStats: ['*'],
  dockerContainerProcesses: ['*']
};

// side-effecting / control functions that must not be called blindly
const SKIP = {
  observe: 'starts an interval (side effect)',
  powerShellStart: 'starts a persistent PowerShell process',
  powerShellRelease: 'stops the PowerShell process'
};

const SLOW = new Set(['getStaticData', 'getDynamicData', 'getAllData', 'inetChecksite', 'inetLatency']);

let currentName = null;
let currentReject = null;

function fail(err) {
  if (currentReject) {
    const r = currentReject;
    currentReject = null;
    r(err);
  }
}
process.on('uncaughtException', (e) => fail(new Error('uncaughtException: ' + (e && e.message))));
process.on('unhandledRejection', (e) => fail(new Error('unhandledRejection: ' + (e && e.message))));

function runOne(name) {
  return new Promise((resolve) => {
    currentName = name;
    const args = ARGS[name] || [];
    const timeoutMs = SLOW.has(name) ? SLOW_TIMEOUT : DEFAULT_TIMEOUT;

    let settled = false;
    const done = (ok, detail) => {
      if (settled) {
        return;
      }
      settled = true;
      currentReject = null;
      clearTimeout(timer);
      resolve({ name, ok, detail });
    };

    const timer = setTimeout(() => done(false, `timeout after ${timeoutMs / 1000}s (hang)`), timeoutMs);
    currentReject = (err) => done(false, err && err.message ? err.message : String(err));

    try {
      const ret = si[name](...args);
      Promise.resolve(ret).then(
        () => done(true, ''),
        (err) => done(false, 'rejected: ' + (err && err.message ? err.message : String(err)))
      );
    } catch (err) {
      done(false, 'throw: ' + (err && err.message ? err.message : String(err)));
    }
  });
}

// runs processes() as on Linux with BusyBox ps, in a child process as platform is fixed at module load
function busyBoxProcesses(name) {
  const row = (pid, comm) => `  ${pid}     0 1.0g 333m     5  0:02   SN   ?      node     ${comm}\n`;
  const ps = `PID   PPID  VSZ  RSS  NI    ELAPSED STAT TT     USER     COMMAND\n${row(1, 'init')}${row(181, name)}${row(190, 'ps')}`;
  const script = `
    Object.defineProperty(process, 'platform', { value: 'linux' });
    require('child_process').exec = (cmd, opts, cb) => setImmediate(() => (cmd.indexOf('-axo') >= 0 ? cb(new Error('bad -o argument'), '', '') : cb(null, ${JSON.stringify(ps)}, '')));
    require(${JSON.stringify(require.resolve('../lib/processes'))}).processes().then((data) => console.log(data.list.map((p) => p.pid).concat(data.sleeping, data.list[0].memVsz, data.list[0].memRss).join()));`;
  return new Promise((resolve) => {
    require('child_process').execFile(process.execPath, ['-e', script], (error, stdout, stderr) => resolve(error ? stderr : stdout.trim()));
  });
}

// runs functions with harmless fake tools in the working directory and a relative PATH entry, returns the fake tools that were called
function toolsRunFromCwd() {
  const fs = require('fs');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'si-cwd-'));
  const log = path.join(dir, 'called.log');
  ['date', 'ls', 'hostname', 'which', 'ip', 'cat', 'df', 'mount', 'ps', 'ioreg', 'sysctl', 'ipconfig', 'nmcli', 'dmidecode', 'lscpu'].forEach((tool) => {
    fs.writeFileSync(path.join(dir, tool), `#!/bin/sh\necho ${tool} >> "${log}"\n`, { mode: 0o755 });
  });
  const script = `
    const si = require(${JSON.stringify(require.resolve('../lib/index'))});
    Promise.all([si.time(), si.osInfo(), si.system(), si.cpu(), si.fsSize(), si.networkInterfaces(), si.processes()]).then(() => process.exit());`;
  return new Promise((resolve) => {
    require('child_process').execFile(process.execPath, ['-e', script], { cwd: dir, timeout: 30000, env: Object.assign({}, process.env, { PATH: `.:${process.env.PATH}` }) }, (error) => {
      const called = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').join() : '';
      fs.readdirSync(dir).forEach((file) => fs.unlinkSync(path.join(dir, file)));
      fs.rmdirSync(dir);
      resolve(error ? `error: ${error.message}` : called);
    });
  });
}

// getMacAddresses() as on Linux with an interface name of a container / VLAN
function macOfContainerInterface() {
  const script = `
    Object.defineProperty(process, 'platform', { value: 'linux' });
    require('child_process').execSync = (cmd) => (cmd === 'which ip' ? '/sbin/ip' : '11: eth0@if34: <UP> mtu 1500\\n    link/ether aa:bb:cc:00:00:01 brd ff:ff:ff:ff:ff:ff\\n');
    console.log(JSON.stringify(require(${JSON.stringify(require.resolve('../lib/network'))}).getMacAddresses()));`;
  return new Promise((resolve) => {
    require('child_process').execFile(process.execPath, ['-e', script], (error, stdout, stderr) => resolve(error ? stderr : stdout.trim()));
  });
}

// versions() on a simulated platform, returns the versions and the started commands
function simulatedVersions(platform, apps) {
  const fs = require('fs');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'si-wün-'));
  const files = [];
  const dirs = [dir, path.join(dir, 'node_modules')];
  fs.mkdirSync(dirs[1]);
  [
    ['grunt', 'grunt-cli', '1.5.0'],
    ['gulp', 'gulp-cli', '3.1.0'],
    ['pm2', 'pm2', '7.1.4']
  ].forEach((tool) => {
    const pkg = path.join(dirs[1], tool[1]);
    dirs.push(pkg);
    files.push(path.join(dir, `${tool[0]}.cmd`), path.join(pkg, 'package.json'));
    fs.mkdirSync(pkg);
    fs.writeFileSync(path.join(dir, `${tool[0]}.cmd`), '');
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: tool[2] }));
  });
  const script = `
    Object.defineProperty(process, 'platform', { value: '${platform}' });
    process.env.PATH = ${JSON.stringify(['.', '', path.join(dir, 'missing'), dir].join(path.delimiter))};
    const calls = [];
    require('child_process').exec = (cmd, opts, cb) => { calls.push(cmd); (cb || opts)(null, 'CLI version: 3.1.0\\nLocal version: Unknown\\n'); };
    const util = require(${JSON.stringify(require.resolve('../lib/util'))});
    util.powerShell = () => Promise.resolve('\\r\\nName      Value\\r\\nPSVersion      5.1.26100.8875      \\r\\nPSEdition      Desktop\\r\\n');
    require(${JSON.stringify(require.resolve('../lib/osinfo'))}).versions('${apps}').then((v) => console.log(JSON.stringify([v, calls])));`;
  return new Promise((resolve) => {
    require('child_process').execFile(process.execPath, ['-e', script], (error, stdout, stderr) => {
      files.forEach((f) => fs.unlinkSync(f));
      dirs.reverse().forEach((d) => fs.rmdirSync(d));
      resolve(error ? stderr : stdout.trim());
    });
  });
}

// dmidecode 3.7 output on simulated linux
function simulatedDmidecode() {
  const script = `
    Object.defineProperty(process, 'platform', { value: 'linux' });
    Object.defineProperty(process, 'arch', { value: 'x64' });
    const out = (cmd) => cmd.indexOf('-t memory') >= 0
      ? 'Physical Memory Array\\n\\tMaximum Capacity: 2 TiB\\n\\nMemory Device\\n\\tSize: 32 GiB\\n\\nMemory Device\\n\\tSize: No Module Installed\\n'
      : cmd.indexOf('-t bios') >= 0 ? '\\tVendor: X\\n\\tPlatform Firmware Revision: 5.17\\n' : '';
    const cp = require('child_process');
    cp.exec = (cmd, opts, cb) => { (cb || opts)(null, out(cmd), ''); };
    cp.execSync = () => '';
    const si = require(${JSON.stringify(require.resolve('../lib/index'))});
    Promise.all([si.memLayout(), si.baseboard(), si.bios()]).then((r) => console.log(JSON.stringify([r[0][0].size, r[0][1].size, r[1].memMax, r[2].revision])));`;
  return new Promise((resolve) => {
    require('child_process').execFile(process.execPath, ['-e', script], (error, stdout, stderr) => resolve(error ? stderr : stdout.trim()));
  });
}

// who (uutils) with uid, BIOS date, CPU name and base frequency on simulated linux
function simulatedLinuxHost() {
  const script = `
    Object.defineProperty(process, 'platform', { value: 'linux' });
    Object.defineProperty(process, 'arch', { value: 'x64' });
    const w = 'USER     TTY      VON              LOGIN@   IDLE   JCPU   PCPU  WHAT\\nsebastia tty2     -                10:26    1:31 m  0.02 s   ?    /usr/bin/gnome-session\\n';
    const outputs = [
      ['who --ips', '---\\n' + w],
      ['who;', '1000     seat0        2026-12-30 10:26\\n1000     tty2         2026-12-30 10:26\\n---\\n' + w],
      ['getent passwd 1000', 'sebastian:x:1000:1000:S:/home/sebastian:/bin/bash\\n'],
      ['-t bios', '\\tVendor: X\\n\\tRelease Date: 06/13/2023\\n'],
      ['lscpu', 'Model name: 13th Gen Intel(R) Core(TM) i5-1340P\\nBase Frequency: 1900000\\n']
    ];
    const cp = require('child_process');
    cp.exec = (cmd, opts, cb) => { (cb || opts)(null, (outputs.find((o) => cmd.indexOf(o[0]) >= 0) || ['', ''])[1], ''); };
    const nmcli = 'ACTIVE:no\\nSSID:x\\nBSSID:AA:BB:CC:00:00:01\\nMODE:Infra\\nCHAN:1\\nFREQ:2412 MHz\\nSIGNAL:85\\nSECURITY:WPA2\\nRSN-FLAGS:psk\\nWPA-FLAGS:';
    cp.execSync = (cmd) => (cmd.indexOf('device wifi list') < 0 ? '' : nmcli + (cmd.indexOf('LC_ALL=C.UTF-8 nmcli') === 0 ? '(none)' : '(keine)') + '\\n');
    const si = require(${JSON.stringify(require.resolve('../lib/index'))});
    Promise.all([si.users(), si.bios(), si.cpu(), si.wifiNetworks()]).then((r) => console.log(JSON.stringify([r[0].map((u) => [u.user, u.tty, u.command]), r[1].releaseDate, r[2].brand, r[2].speed, r[3][0].wpaFlags, r[3][0].rsnFlags])));`;
  return new Promise((resolve) => {
    require('child_process').execFile(process.execPath, ['-e', script], (error, stdout, stderr) => resolve(error ? stderr : stdout.trim()));
  });
}

// all modules must use util.execCwd, util.execSyncCwd, util.execFileSyncCwd (fixed cwd)
function rawChildProcessUsage() {
  const fs = require('fs');
  const lib = require('path').join(__dirname, '..', 'lib');
  return fs.readdirSync(lib).filter((file) => file !== 'util.js' && /require\('child_process'\)(?!\.execFile;)/.test(fs.readFileSync(`${lib}/${file}`, 'utf8')));
}

// regression checks for the fixed bugs (input -> must not crash/hang)
async function regressions() {
  const checks = [];
  const withTimeout = (p, ms) => Promise.race([Promise.resolve(p).then((v) => ({ v })).catch((e) => ({ e })), new Promise((r) => setTimeout(() => r({ hang: true }), ms))]);

  // get() with a non-string value must not crash the process
  checks.push(
    withTimeout(si.get({ cpu: 5 }), 10000).then((r) => ({
      name: "get({cpu:5}) does not crash",
      ok: !r.hang && !r.e,
      detail: r.hang ? 'HANG' : r.e ? r.e.message : ''
    }))
  );
  // get() must ignore control functions (no setInterval leak / crash)
  checks.push(
    withTimeout(si.get({ observe: 'x' }), 10000).then((r) => ({
      name: "get({observe}) is blocked",
      ok: !r.hang && !r.e,
      detail: r.hang ? 'HANG' : r.e ? r.e.message : ''
    }))
  );
  // versions() single-key must resolve, not hang
  checks.push(
    withTimeout(si.versions('kernel'), 10000).then((r) => ({
      name: "versions('kernel') resolves",
      ok: !r.hang && !r.e,
      detail: r.hang ? 'HANG' : r.e ? r.e.message : ''
    }))
  );
  // processLoad() with the pollution sentinel must resolve
  checks.push(
    withTimeout(si.processLoad('------'), 15000).then((r) => ({
      name: "processLoad('------') resolves",
      ok: !r.hang && !r.e,
      detail: r.hang ? 'HANG' : r.e ? r.e.message : ''
    }))
  );
  // a line break in a process name (BusyBox ps) must not crash the process or add a row, short memory values and state 'SN'
  for (const name of ['a\nb', 'x\n1 0 1 1 0 9 R']) {
    checks.push(busyBoxProcesses(name).then((out) => ({
      name: `processes() with process name ${JSON.stringify(name)}`,
      ok: out === '1,181,190,3,1048576,340992',
      detail: out
    })));
  }
  // commands must never resolve to files in the caller's cwd
  if (process.platform !== 'win32') {
    checks.push(toolsRunFromCwd().then((out) => ({ name: 'no tools from the working directory (relative PATH entry)', ok: out === '', detail: out })));
  }
  checks.push(macOfContainerInterface().then((out) => ({ name: 'MAC address of eth0@if34', ok: out === '{"eth0":"aa:bb:cc:00:00:01"}', detail: out })));
  checks.push(
    simulatedVersions('win32', 'grunt, gulp, pm2, powershell').then((out) => ({
      name: 'versions() on windows does not start grunt, gulp, pm2',
      ok: out === '[{"grunt":"1.5.0","gulp":"3.1.0","pm2":"7.1.4","powershell":"5.1.26100.8875"},[]]',
      detail: out
    }))
  );
  checks.push(simulatedVersions('linux', 'gulp').then((out) => ({ name: 'versions() gulp version only', ok: out === '[{"gulp":"3.1.0"},["gulp --version"]]', detail: out })));
  const dmiSizes = ['512 bytes', '512 kB', '512 KiB', '16384 MB', '512 MiB', '32 GB', '32 GiB', '2 TB', '2 TiB', 'No Module Installed', ''].map(require('../lib/util').parseDmiSize).join();
  checks.push({ name: 'dmidecode sizes (GB and GiB)', ok: dmiSizes === '512,524288,524288,17179869184,536870912,34359738368,34359738368,2199023255552,2199023255552,0,0', detail: dmiSizes });
  checks.push(simulatedDmidecode().then((out) => ({ name: 'memLayout(), baseboard(), bios() with dmidecode 3.7', ok: out === '[34359738368,0,2199023255552,"5.17"]', detail: out })));
  checks.push(
    simulatedLinuxHost().then((out) => ({
      name: 'users() with uutils who, bios() date, cpu() brand and speed, wifiNetworks() flags',
      ok: out === '[[["sebastian","tty2","/usr/bin/gnome-session"]],"2023-06-13","Core™ i5-1340P",1.9,[],["psk"]]',
      detail: out
    }))
  );
  const raw = rawChildProcessUsage();
  checks.push({ name: 'child_process only used with fixed cwd', ok: raw.length === 0, detail: raw.join() });
  return Promise.all(checks);
}

(async () => {
  const only = process.argv.slice(2);
  const names = Object.keys(si)
    .filter((k) => typeof si[k] === 'function')
    .filter((k) => (only.length ? only.indexOf(k) >= 0 : true));

  const results = [];
  const skipped = [];

  for (const name of names) {
    if (SKIP[name] && !only.length) {
      skipped.push({ name, reason: SKIP[name] });
      continue;
    }
    process.stdout.write(`. ${name} `.padEnd(34, '.'));
    const res = await runOne(name);
    process.stdout.write(res.ok ? ' PASS\n' : ` FAIL  (${res.detail})\n`);
    results.push(res);
  }

  console.log('\n--- Regression checks (fixed bugs) ---');
  const reg = await regressions();
  reg.forEach((r) => console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : '  (' + r.detail + ')'}`));

  const failed = results.filter((r) => !r.ok).concat(reg.filter((r) => !r.ok));
  console.log('\n----------------------------------------');
  console.log(`Functions: ${results.length}  PASS: ${results.filter((r) => r.ok).length}  FAIL: ${results.filter((r) => !r.ok).length}  SKIP: ${skipped.length}`);
  console.log(`Regression checks: ${reg.length}  PASS: ${reg.filter((r) => r.ok).length}  FAIL: ${reg.filter((r) => !r.ok).length}`);
  if (skipped.length) {
    console.log('Skipped: ' + skipped.map((s) => `${s.name} (${s.reason})`).join(', '));
  }
  if (failed.length) {
    console.log('\nFAILED:');
    failed.forEach((r) => console.log(`  - ${r.name}: ${r.detail}`));
    process.exit(1);
  }
  console.log('\nAll tests passed.');
  process.exit(0);
})();
