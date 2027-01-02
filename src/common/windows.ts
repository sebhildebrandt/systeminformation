import { spawn } from 'node:child_process';
import { fileExists } from '../common/files';
import { EXEC_CWD, WINDIR, WINDOWS } from './const';
import { shareInflight } from './exec';
import { toInt } from './index';
import { bluetoothVendors, usbVendor } from './mappings';

// ----------------------------------------------------------------------------
// PowerShell Wrapper - pool of persistent PowerShell processes
// ----------------------------------------------------------------------------

const JOB_TIMEOUT_MS = 60000; // a hung WMI query must not block a worker + its queue forever
let _powerShell = '';

// Windows PowerShell 5.1 only
const pickPowerShellExecutable = async () => {
  if (!WINDOWS) return '';
  if (!_powerShell) {
    const defaultPath = String.raw`${WINDIR}\system32\WindowsPowerShell\v1.0\powershell.exe`;
    if (await fileExists(defaultPath)) {
      _powerShell = defaultPath;
    } else {
      _powerShell = 'powershell.exe';
    }
  }
  return _powerShell;
};

// Script as single-quoted PowerShell literal of {"s":script}, decoded with ConvertFrom-Json - works in
// ConstrainedLanguage (no [Convert]/[Text.Encoding]). Non-ASCII is \u-escaped, so only ' needs doubling
// (PowerShell also treats ‘ ’ ‚ ‛ as quotes - they are escaped too) and the literal cannot be broken out of.
export const psScriptLiteral = (script: string) =>
  JSON.stringify({ s: script })
    .replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .replace(/'/g, "''");

// Minimal “split by \n but keep remainder”
function splitLines(buffered: string) {
  const lines = [];
  let start = 0;
  while (true) {
    const idx = buffered.indexOf('\n', start);
    if (idx === -1) break;
    // keep content without trailing \r
    let line = buffered.slice(start, idx);
    if (line.endsWith('\r')) line = line.slice(0, -1);
    lines.push(line);
    start = idx + 1;
  }
  return { lines, rest: buffered.slice(start) };
}

class PowerShellWorker {
  exe: string;
  env: NodeJS.ProcessEnv;
  child: any;
  pending: Map<
    string,
    {
      resolve: (value: any) => void;
      reject: (reason?: any) => void;
      endMarker: string;
      json: boolean;
      __result?: string;
      __ok?: boolean;
      __timer?: ReturnType<typeof setTimeout>;
    }
  >;
  stdoutBuf: string;
  stderrBuf: string;
  queue: Array<{
    id: string;
    script: string;
    endMarker: string;
    resolve: (value: any) => void;
    reject: (reason?: any) => void;
    json: boolean;
    __timer?: ReturnType<typeof setTimeout>;
  }>;
  busy: boolean;
  dead: boolean;
  constructor({ exe, env }: { exe: string; env: NodeJS.ProcessEnv }) {
    this.exe = exe;
    this.env = env;
    this.child = null;

    this.pending = new Map(); // id -> { resolve, reject, endMarker }
    this.stdoutBuf = '';
    this.stderrBuf = '';

    this.queue = [];
    this.busy = false;
    this.dead = false;
  }

  start() {
    if (this.child) return;

    // Keep it alive and read commands from stdin.
    // -Command - tells PowerShell to read commands from stdin.
    // -NoLogo/-NoProfile speed up.
    // -NonInteractive reduces prompts.
    const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'];

    this.child = spawn(this.exe, args, {
      stdio: 'pipe',
      windowsHide: true,
      cwd: EXEC_CWD,
      env: { ...process.env, ...this.env }
    });

    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');

    this.child.stdout.on('data', (chunk: string) => this._onStdout(chunk));
    this.child.stderr.on('data', (chunk: string) => this._onStderr(chunk));

    this.child.stdin.on('error', () => {});

    this.child.on('error', (err: Error) => this._fail(err));
    this.child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      this._fail(new Error(`PowerShell exited (code=${code}, signal=${signal})`));
    });

    // Initialize - setting .NET properties throws in ConstrainedLanguage (WDAC/App Control), output stays usable
    this._writeRaw('try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}\n');

    this.child.unref();
    this.child.stdin.unref();
    this.child.stdout.unref();
    this.child.stderr.unref();
  }

  _fail(err: Error) {
    this.dead = true;
    for (const job of this.pending.values()) {
      if (job.__timer) clearTimeout(job.__timer);
      job.reject(err);
    }
    this.pending.clear();
    for (const job of this.queue) job.reject(err);
    this.queue = [];
  }

  stop() {
    if (!this.child) return;
    try {
      this._writeRaw('exit\n');
      this.child.stdin.end();
    } catch {
      // ignore
    } finally {
      try {
        this.child.kill();
      } catch {}
      this.child = null;
    }
  }

  exec(script: string): Promise<any> {
    const json = script.toLowerCase().includes('convertto-json');
    if (this.dead) return Promise.reject(new Error('Worker is dead'));
    this.start();

    const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const endMarker = `__PS_END__${id}__`;

    return new Promise((resolve, reject) => {
      this.queue.push({ id, script, endMarker, resolve, reject, json });
      this._pump();
    });
  }

  _json(result: string) {
    const trimmed = result.replace(/\r\n/g, '').trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return null;
      }
    }
    return null;
  }

  _pump() {
    if (this.busy || this.dead) return;
    const job = this.queue.shift();
    if (!job) return;

    this.busy = true;
    this.pending.set(job.id, job);

    // cmdlets and language elements only: ConstrainedLanguage blocks [Convert], [Text.Encoding], [ScriptBlock], [Console]
    const wrapper = `
$__id = '${job.id}';
$__end = '${job.endMarker}';
$__script = (ConvertFrom-Json '${psScriptLiteral(job.script)}').s;

$ErrorActionPreference = 'Continue';
try {
  # Evaluate script in a scriptblock; capture all streams.
  # 'Continue' (v5 semantics): non-terminating errors become inline text and
  # partial output of multi-statement scripts survives; only hard failures
  # reach the catch block.
  # child scope: variables of one job do not leak into the next
  $__out = & { Invoke-Expression $args[0] } $__script *>&1 | Out-String;
  $__ok = $true;
} catch {
  $__out = ($_ | Out-String);
  $__ok = $false;
}

$__payload = @{ id = $__id; ok = $__ok; out = $__out } | ConvertTo-Json -Compress;
Write-Output $__payload;
Write-Output $__end;
`;

    try {
      this._writeRaw(`${wrapper.replace(/\r?\n/g, '\n')}\n`);
    } catch (err) {
      this._fail(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    this.child?.stdout?.ref();

    job.__timer = setTimeout(() => {
      if (this.pending.has(job.id)) {
        this._fail(new Error(`PowerShell command timed out after ${JOB_TIMEOUT_MS} ms`));
        try {
          this.child?.kill();
        } catch {}
      }
    }, JOB_TIMEOUT_MS);
    job.__timer.unref?.();
  }

  load() {
    return this.queue.length + (this.busy ? 1 : 0);
  }

  _writeRaw(text: string) {
    if (!this.child?.stdin?.writable) {
      throw new Error('PowerShell stdin not writable');
    }
    this.child.stdin.write(text, 'utf8');
  }

  _onStdout(chunk: string) {
    this.stdoutBuf += chunk;
    const { lines, rest } = splitLines(this.stdoutBuf);
    this.stdoutBuf = rest;

    for (const line of lines) {
      if (line.startsWith('__PS_END__') && line.endsWith('__')) {
        const id = line.slice('__PS_END__'.length, -'__'.length);
        const job = this.pending.get(id);
        if (job) {
          if (job.__timer) clearTimeout(job.__timer);
          this.pending.delete(id);
          this.busy = false;
          if (job.__result != null) {
            if (job.json) job.resolve(job.__ok === false ? null : this._json(job.__result));
            else job.resolve(job.__result);
          } else job.resolve(job.json ? null : '');
          this._pump();
          if (!this.busy) this.child?.stdout?.unref();
        }
        continue;
      }

      if (line?.startsWith('{') && line.endsWith('}')) {
        try {
          const msg = JSON.parse(line);
          const job = this.pending.get(msg.id);
          if (job) {
            job.__result = String(msg.out ?? '');
            job.__ok = msg.ok !== false;
          }
        } catch {}
      }
    }
  }

  _onStderr(chunk: string) {
    this.stderrBuf = (this.stderrBuf + chunk).slice(-8192);
  }
}

class PowerShellPool {
  size: number;
  exe: string;
  env: NodeJS.ProcessEnv;
  workers: PowerShellWorker[];
  _started: Promise<void> | null;
  _generation: number;

  constructor({ size = 2, env = { LANG: 'en_US.UTF-8' } }: { size?: number; env?: NodeJS.ProcessEnv } = {}) {
    this.size = Math.max(1, Math.trunc(size));
    this.env = env;
    this.workers = [];
    this.exe = '';
    this._started = null;
    this._generation = 0;
  }

  start(): Promise<void> {
    if (!this._started) {
      // a stop() while the executable is looked up invalidates this start - otherwise its
      // workers would land in the pool after the release and never be stopped
      const generation = ++this._generation;
      this._started = (async () => {
        const exe = await pickPowerShellExecutable();
        if (generation !== this._generation) return;
        this.exe = exe;
        this._spawn();
      })().catch((err) => {
        if (generation === this._generation) this._started = null;
        throw err;
      });
    }
    return this._started;
  }

  async exec(script: string) {
    await this.start();
    // released while this call waited for the start - start again
    if (!this.workers.length) await this.start();
    if (!this.workers.length) throw new Error('PowerShell pool not available');
    this.workers = this.workers.filter((w) => !w.dead);
    let w = this.workers.reduce<PowerShellWorker | undefined>((best, cur) => (!best || cur.load() < best.load() ? cur : best), undefined);
    // grow on demand only: spawning all workers at once is expensive on slow machines
    if (!w || (w.load() > 0 && this.workers.length < this.size)) w = this._spawn();
    return w.exec(script);
  }

  _spawn() {
    const w = new PowerShellWorker({ exe: this.exe, env: this.env });
    w.start();
    this.workers.push(w);
    return w;
  }

  async stop() {
    this._generation++;
    for (const w of this.workers) w.stop();
    this.workers = [];
    this._started = null;
  }
}

// Sysnative: 64-bit reg.exe from a 32-bit node process
export const REG_EXE = `${WINDIR}\\${process.arch === 'ia32' && Object.hasOwn(process.env, 'PROCESSOR_ARCHITEW6432') ? 'Sysnative' : 'System32'}\\reg.exe`;

export const psArray = (value: any): any[] => (Array.isArray(value) ? value : value == null || value === '' ? [] : [value]);

export const ps = new PowerShellPool({ size: 4 });

// static hardware/OS data: queried once per process and shared
const _psStatic = new Map<string, Promise<any>>();
export const psStatic = (script: string): Promise<any> => {
  let result = _psStatic.get(script);
  if (!result) {
    // WMI not ready yet (e.g. right after boot) gives null (JSON) or error text - query again next
    // time. Also hit by a JSON query with no instances: that is re-run, but stays correct
    result = ps.exec(script).then(
      (value) => {
        if (value == null || (typeof value === 'string' && value.includes('FullyQualifiedErrorId'))) {
          _psStatic.delete(script);
        }
        return value;
      },
      (err) => {
        _psStatic.delete(script);
        throw err;
      }
    );
    _psStatic.set(script, result);
  }
  return result;
};

if (WINDOWS) {
  process.on('exit', () => ps.stop());
}

// DEVPKEY_Device_LocationInfo reads "PCI bus 1, device 0, function 0" - and is localised, so only
// the three decimal numbers are reliable. PCI addresses are written in hex, hence the conversion.
export const parseWindowsLocationInfo = (value: string) => {
  const text = String(value ?? '').trim();
  if (!/pci/i.test(text)) {
    return '';
  }
  const numbers = text.match(/\d+/g);
  if (numbers?.length !== 3) {
    return '';
  }
  const [bus, device, fn] = numbers.map((part) => parseInt(part, 10));
  if ([bus, device, fn].some((part) => Number.isNaN(part))) {
    return '';
  }
  return `${bus.toString(16).padStart(2, '0')}:${device.toString(16).padStart(2, '0')}.${fn.toString(16)}`;
};

// rows of "<pnp instance id>|<location info>"
export const parseWindowsPnpLocations = (stdout: any) => {
  const result = new Map<string, string>();
  for (const line of String(stdout ?? '').split('\n')) {
    const separator = line.indexOf('|');
    if (separator < 1) {
      continue;
    }
    const busAddress = parseWindowsLocationInfo(line.substring(separator + 1));
    if (busAddress) {
      result.set(line.substring(0, separator).trim().toLowerCase(), busAddress);
    }
  }
  return result;
};

// EnumDisplayDevices returns the full pnp instance id on current windows, but only the
// VEN/DEV/SUBSYS/REV prefix on older ones. A prefix shared by two identical cards cannot identify
// either of them, so it only counts when exactly one device matches.
export const matchPnpLocation = (deviceId: string, locations: Map<string, string>) => {
  const id = String(deviceId ?? '')
    .trim()
    .toLowerCase();
  if (!id) {
    return '';
  }
  const exact = locations.get(id);
  if (exact) {
    return exact;
  }
  const candidates = [...locations].filter(([instanceId]) => instanceId.startsWith(`${id}\\`));
  return candidates.length === 1 ? candidates[0][1] : '';
};

const PS_PNP_DISPLAY_LOCATIONS =
  'Get-PnpDevice -Class Display -PresentOnly -ErrorAction SilentlyContinue | ForEach-Object { ' +
  '$l = ($_ | Get-PnpDeviceProperty -KeyName DEVPKEY_Device_LocationInfo -ErrorAction SilentlyContinue).Data; "$($_.InstanceId)|$l" }';

let _pciBusKey = '';
let _pciBusAddresses = new Map<string, string>();

// Get-PnpDevice is expensive: only queried again when the PCI adapters in the win32_VideoController output change
export const windowsPciBusAddresses = async (videoControllerOutput: string) => {
  // failed query, not "no adapter"
  if (!videoControllerOutput.trim()) {
    return _pciBusAddresses;
  }
  const ids = [...videoControllerOutput.matchAll(/^PNPDeviceID\s*:\s*(PCI\\.*)$/gim)].map((match) => match[1].trim().toLowerCase()).sort();
  const key = ids.join('|');
  if (!key) {
    return new Map<string, string>();
  }
  if (key === _pciBusKey) {
    return _pciBusAddresses;
  }
  try {
    const locations = parseWindowsPnpLocations(await shareInflight(`pnpDisplayLocations|${key}`, () => ps.exec(PS_PNP_DISPLAY_LOCATIONS)));
    // incomplete (timeout, adapter still starting): try again with the next call
    if (ids.every((id) => locations.has(id))) {
      _pciBusKey = key;
      _pciBusAddresses = locations;
    }
    return locations;
  } catch {
    return new Map<string, string>();
  }
};

// USB: VID_046D, Bluetooth: VID&0002046D or VID&02046D (vendor ID source first)
export const hidId = (deviceId: string, key: string): string => {
  const match = deviceId.match(new RegExp(`${key}(?:_|&(?:[0-9A-F]{2}|[0-9A-F]{4})?)([0-9A-F]{4})(?![0-9A-F])`, 'i'));
  return match ? match[1].toLowerCase() : '';
};

// Manufacturer is the driver vendor (mostly Microsoft), only used without vendor ID
export const hidVendor = (deviceId: string, manufacturer?: string): { vendor: string; vendorId: string } => {
  const vendorId = hidId(deviceId, 'VID');
  if (!vendorId) {
    return { vendor: (manufacturer || '').trim(), vendorId };
  }
  // vendor ID source: 01 = Bluetooth SIG, 02 = USB
  const isSig = /VID&(00)?01[0-9A-F]{4}(?![0-9A-F])/i.test(deviceId);
  return { vendor: isSig ? bluetoothVendors[parseInt(vendorId, 16)] || '' : usbVendor(vendorId), vendorId };
};

export const hidSerial = (deviceId: string): string => {
  const last = deviceId.split('\\').pop() || '';
  return last.includes('&') ? '' : last;
};

export const hidConnection = (deviceId: string): string => {
  const id = deviceId.toUpperCase();
  // Bluetooth HID service UUIDs: {00001124-...} classic, {00001812-...} low energy
  if (id.includes('BTHENUM') || id.startsWith('BTH') || id.includes('{00001124') || id.includes('{00001812')) {
    return 'bluetooth';
  }
  if (id.startsWith('USB') || (id.startsWith('HID') && id.includes('VID_'))) {
    return 'usb';
  }
  if (id.startsWith('ACPI') || id.startsWith('PS2')) {
    return 'internal';
  }
  return '';
};

// IPv4 default routes of `netstat -r`, lowest metric (= used by Windows) first
export const parseDefaultRoutes = (stdout: string) =>
  stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length >= 5 && parts.join(' ').includes('0.0.0.0 0.0.0.0') && !/[a-zA-Z]/.test(parts.join('')))
    .map((parts) => ({ gateway: parts[parts.length - 3], ip: parts[parts.length - 2], metric: toInt(parts[parts.length - 1]) }))
    .sort((a, b) => a.metric - b.metric);
