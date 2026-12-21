import { readdir, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { getValue, nextTick, toInt } from '../common';
import { execOptsLinux } from '../common/const';
import { initDisplay } from '../common/defaults';
import { exec, execSave } from '../common/exec';
import { readSysfs } from '../common/files';
import { cloneObj } from '../common/index';
import { isRaspberry } from '../common/raspberry';
import { isSafePathSegment } from '../common/security';
import type { DisplayData } from '../common/types';

const parseLinesLinuxEdid = (edid: string) => {
  // parsen EDID
  // --> model
  // --> resolutionx
  // --> resolutiony
  // --> builtin = false
  // --> pixeldepth (?)
  // --> sizex
  // --> sizey
  const result = cloneObj(initDisplay);
  // find first "Detailed Timing Description"
  let start = 108;
  if (edid.substring(start, start + 6) === '000000') {
    start += 36;
  }
  if (edid.substring(start, start + 6) === '000000') {
    start += 36;
  }
  if (edid.substring(start, start + 6) === '000000') {
    start += 36;
  }
  if (edid.substring(start, start + 6) === '000000') {
    start += 36;
  }
  result.resolutionX = parseInt(`0x0${edid.substring(start + 8, start + 9)}${edid.substring(start + 4, start + 6)}`, 16);
  result.resolutionY = parseInt(`0x0${edid.substring(start + 14, start + 15)}${edid.substring(start + 10, start + 12)}`, 16);
  result.sizeX = parseInt(`0x0${edid.substring(start + 28, start + 29)}${edid.substring(start + 24, start + 26)}`, 16);
  result.sizeY = parseInt(`0x0${edid.substring(start + 29, start + 30)}${edid.substring(start + 26, start + 28)}`, 16);
  // monitor name
  start = edid.indexOf('000000fc00'); // find first "Monitor Description Data"
  if (start >= 0) {
    let model_raw = edid.substring(start + 10, start + 36);
    if (model_raw.indexOf('0a') !== -1) {
      model_raw = model_raw.substring(0, model_raw.indexOf('0a'));
    }
    try {
      if (model_raw.length > 2) {
        result.model = (model_raw.match(/.{1,2}/g) || [])
          .map((v) => {
            return String.fromCharCode(parseInt(v, 16));
          })
          .join('');
      }
    } catch {}
  } else {
    result.model = '';
  }
  return result;
};

const parseLinesLinuxDisplays = (lines: string[], depth: number) => {
  const displays: DisplayData[] = [];
  let currentDisplay = cloneObj(initDisplay);
  let is_edid = false;
  let is_current = false;
  let edid_raw = '';
  let start = 0;
  const applyEdid = () => {
    const edid_decoded = parseLinesLinuxEdid(edid_raw);
    currentDisplay.vendor = edid_decoded.vendor;
    currentDisplay.model = edid_decoded.model;
    currentDisplay.resolutionX = edid_decoded.resolutionX;
    currentDisplay.resolutionY = edid_decoded.resolutionY;
    currentDisplay.sizeX = edid_decoded.sizeX;
    currentDisplay.sizeY = edid_decoded.sizeY;
    currentDisplay.pixelDepth = depth;
    is_edid = false;
  };
  for (let i = 1; i < lines.length; i++) {
    // start with second line
    if ('' !== lines[i].trim()) {
      if (' ' !== lines[i][0] && '\t' !== lines[i][0] && lines[i].toLowerCase().indexOf(' connected ') !== -1) {
        // first line of new entry
        if (is_edid && edid_raw) {
          // pending EDID belongs to the previous display
          applyEdid();
        }
        if (
          currentDisplay.model ||
          currentDisplay.main ||
          currentDisplay.builtin ||
          currentDisplay.connection ||
          currentDisplay.sizeX !== null ||
          currentDisplay.pixelDepth !== null ||
          currentDisplay.resolutionX !== null
        ) {
          // push last display to array
          displays.push(currentDisplay);
          currentDisplay = cloneObj(initDisplay);
        }
        const parts = lines[i].split(' ');
        currentDisplay.connection = parts[0];
        currentDisplay.main = lines[i].toLowerCase().indexOf(' primary ') >= 0;
        currentDisplay.builtin = parts[0].toLowerCase().indexOf('edp') >= 0;
        const geometry = lines[i].match(/\d+x\d+\+(-?\d+)\+(-?\d+)/);
        if (geometry) {
          currentDisplay.positionX = toInt(geometry[1]);
          currentDisplay.positionY = toInt(geometry[2]);
        }
      }

      // try to read EDID information
      if (is_edid) {
        if (lines[i].search(/\S|$/) > start) {
          edid_raw += lines[i].toLowerCase().trim();
        } else {
          // parsen EDID
          applyEdid();
        }
      }
      if (lines[i].toLowerCase().indexOf('edid:') >= 0) {
        is_edid = true;
        edid_raw = '';
        start = lines[i].search(/\S|$/);
      }
      if (lines[i].toLowerCase().indexOf('*current') >= 0) {
        const parts1 = lines[i].split('(');
        if (parts1 && parts1.length > 1 && parts1[0].indexOf('x') >= 0) {
          const resParts = parts1[0].trim().split('x');
          currentDisplay.currentResX = toInt(resParts[0]);
          currentDisplay.currentResY = toInt(resParts[1]);
        }
        is_current = true;
      }
      if (is_current && lines[i].toLowerCase().indexOf('clock') >= 0 && lines[i].toLowerCase().indexOf('hz') >= 0 && lines[i].toLowerCase().indexOf('v: height') >= 0) {
        const parts1 = lines[i].split('clock');
        if (parts1 && parts1.length > 1 && parts1[1].toLowerCase().indexOf('hz') >= 0) {
          currentDisplay.currentRefreshRate = toInt(parts1[1]);
        }
        is_current = false;
      }
    }
  }

  // pushen displays
  if (is_edid && edid_raw) {
    // EDID was the last block in the output
    applyEdid();
  }
  if (
    currentDisplay.model ||
    currentDisplay.main ||
    currentDisplay.builtin ||
    currentDisplay.connection ||
    currentDisplay.sizeX !== null ||
    currentDisplay.pixelDepth !== null ||
    currentDisplay.resolutionX !== null
  ) {
    // still information there
    displays.push(currentDisplay);
  }
  // mirrored outputs share position and resolution (issue #930)
  displays.forEach((display, i) => {
    display.mirror = displays.some(
      (other, j) => j !== i && other.positionX === display.positionX && other.positionY === display.positionY && other.currentResX === display.currentResX && other.currentResY === display.currentResY
    );
  });
  return displays;
};

// _NET_WORKAREA (EWMH) is one rect for the whole virtual screen - intersecting it per display is the same
// heuristic chromium / electron use on X11. Wayland has no equivalent protocol, so the values stay null there
const getWorkAreaLinux = async (displays: DisplayData[]): Promise<DisplayData[]> => {
  try {
    const { stdout } = await execSave('xprop -root _NET_WORKAREA 2>/dev/null');
    const values = (stdout.toString().split('=')[1] || '').split(',').map((value) => toInt(value));
    const [areaX, areaY, areaWidth, areaHeight] = values;
    if (values.length < 4 || !areaWidth || !areaHeight) {
      return displays;
    }
    displays.forEach((display) => {
      const width = display.currentResX || display.resolutionX;
      const height = display.currentResY || display.resolutionY;
      if (!width || !height) {
        return;
      }
      const left = Math.max(display.positionX, areaX);
      const top = Math.max(display.positionY, areaY);
      const right = Math.min(display.positionX + width, areaX + areaWidth);
      const bottom = Math.min(display.positionY + height, areaY + areaHeight);
      if (right > left && bottom > top) {
        display.workAreaResolutionX = right - left;
        display.workAreaResolutionY = bottom - top;
        display.workAreaPositionX = left;
        display.workAreaPositionY = top;
      }
    });
  } catch {}
  return displays;
};

export const dpmsToPowerState = (value: string) => {
  const state = value.trim().toLowerCase();
  return state === 'on' || state === 'off' || state === 'standby' || state === 'suspend' ? state : '';
};

// xrandr names the connector HDMI-1 where drm calls it card0-HDMI-A-1
export const normalizeDrmConnector = (name: string) =>
  name
    .replace(/^card\d+-/, '')
    .replace(/^(HDMI|DVI)-[AB]-/i, '$1-')
    .toLowerCase();

// /sys/class/drm/cardN/device is a symlink ending in the PCI address of the gpu (#974)
export const parseDrmDevicePath = (target: string) => {
  const address = (target.split('/').pop() || '').replace(/^0000:/, '');
  return /^[\da-f]{2}:[\da-f]{2}\.[\da-f]$/i.test(address) ? address : '';
};

export const drmConnectorInfo = async (path = '/sys/class/drm') => {
  const result = new Map<string, { powerState: string; gpuBusAddress: string }>();
  let connectors: string[] = [];
  try {
    connectors = (await readdir(path)).filter((name) => /^card\d+-/.test(name) && isSafePathSegment(name));
  } catch {
    return result;
  }
  const busAddresses = new Map<string, string>();
  for (const connector of connectors) {
    const card = connector.replace(/-.*$/, '');
    if (!busAddresses.has(card)) {
      busAddresses.set(card, parseDrmDevicePath(await readlink(join(path, card, 'device')).catch(() => '')));
    }
    const key = normalizeDrmConnector(connector);
    let gpuBusAddress = busAddresses.get(card) || '';
    // card0-HDMI-A-1 and card1-HDMI-A-1 share the key - then it cannot tell which gpu drives the display
    const existing = result.get(key);
    if (existing && existing.gpuBusAddress !== gpuBusAddress) {
      gpuBusAddress = '';
    }
    result.set(key, {
      powerState: dpmsToPowerState(await readSysfs(join(path, connector, 'dpms'))),
      gpuBusAddress
    });
  }
  return result;
};

// dpms is per connector, but a compositor puts every output to sleep at once - so one distinct
// value also covers displays whose connector xrandr spells differently (#916). The same holds
// for the bus address as long as there is exactly one gpu (#974)
const applyDrmInfo = async (displays: DisplayData[]) => {
  const info = await drmConnectorInfo();
  if (!info.size) {
    return displays;
  }
  const single = (pick: (entry: { powerState: string; gpuBusAddress: string }) => string) => {
    const values = new Set([...info.values()].map(pick).filter(Boolean));
    return values.size === 1 ? [...values][0] : '';
  };
  const powerStateFallback = single((entry) => entry.powerState);
  const busAddressFallback = single((entry) => entry.gpuBusAddress);
  for (const display of displays) {
    const entry = info.get(normalizeDrmConnector(display.connection || ''));
    display.powerState = entry?.powerState || powerStateFallback;
    display.gpuBusAddress = display.gpuBusAddress || entry?.gpuBusAddress || busAddressFallback;
  }
  return displays;
};

// xdpyinfo / xrandr need an X session - DRM sysfs knows the connectors incl. EDID without one
export const drmDisplays = async (path = '/sys/class/drm'): Promise<DisplayData[]> => {
  const result: DisplayData[] = [];
  let connectors: string[] = [];
  try {
    connectors = (await readdir(path)).filter((name) => /^card\d+-/.test(name) && isSafePathSegment(name)).sort();
  } catch {
    return result;
  }
  for (const connector of connectors) {
    const dir = join(path, connector);
    if ((await readSysfs(join(dir, 'status'))) !== 'connected') {
      continue;
    }
    const display = cloneObj(initDisplay);
    display.connection = connector.replace(/^card\d+-/, '');
    display.gpuBusAddress = parseDrmDevicePath(await readlink(join(path, connector.replace(/-.*$/, ''), 'device')).catch(() => ''));
    display.builtin = /^(edp|lvds|dsi)/i.test(display.connection);
    display.positionX = 0;
    display.positionY = 0;
    // first entry of 'modes' is the preferred / active mode
    const mode = (await readSysfs(join(dir, 'modes'))).split('\n')[0].split('x');
    if (mode.length === 2) {
      display.currentResX = toInt(mode[0]);
      display.currentResY = toInt(mode[1]);
    }
    try {
      const edid = (await readFile(join(dir, 'edid'))).toString('hex');
      if (edid) {
        const decoded = parseLinesLinuxEdid(edid);
        display.model = decoded.model;
        display.resolutionX = decoded.resolutionX;
        display.resolutionY = decoded.resolutionY;
        display.sizeX = decoded.sizeX;
        display.sizeY = decoded.sizeY;
      }
    } catch {}
    result.push(display);
  }
  // no window manager, so no "primary" - and sorting by name would put HDMI in front of eDP
  const main = result.find((display) => display.builtin) || result[0];
  if (main) {
    main.main = true;
  }
  return result;
};

export const displays = async () => {
  await nextTick();
  const result: DisplayData[] = [];

  try {
    // Raspberry: https://elinux.org/RPI_vcgencmd_usage
    if (await isRaspberry()) {
      const { stdout } = await exec("fbset -s 2> /dev/null | grep 'mode \"' ; tvservice -s 2> /dev/null; tvservice -n 2> /dev/null;", execOptsLinux);
      const lines = stdout.split('\n');
      if (lines.length > 2 && lines[0].indexOf('mode "') >= 0 && lines[1].indexOf('0x12000a') > -1) {
        const parts = lines[0].replace('mode', '').replace(/"/g, '').trim().split('x');
        if (parts.length === 2) {
          result.push({
            powerState: '',
            gpu: '',
            gpuBusAddress: '',
            vendor: '',
            vendorId: null,
            model: getValue(lines, 'device_name', '='),
            productionYear: null,
            serial: null,
            deviceName: '',
            displayId: null,
            main: true,
            mirror: false,
            builtin: false,
            connection: 'HDMI',
            sizeX: null,
            sizeY: null,
            pixelDepth: null,
            resolutionX: toInt(parts[0]),
            resolutionY: toInt(parts[1]),
            currentResX: null,
            currentResY: null,
            positionX: 0,
            positionY: 0,
            workAreaResolutionX: null,
            workAreaResolutionY: null,
            workAreaPositionX: null,
            workAreaPositionY: null,
            currentRefreshRate: null,
            scale: null
          });
        }
      }
    }

    let stdout = '';
    try {
      ({ stdout } = await execSave("xdpyinfo 2>/dev/null | grep 'depth of root window' | awk '{ print $5 }'"));
      let depth = 0;
      const lines = stdout.split('\n');
      depth = parseInt(lines[0], 10) || 0;
      try {
        ({ stdout } = await exec('xrandr --verbose 2>/dev/null', execOptsLinux));
        const lines = stdout.toString().split('\n');
        // xrandr result replaces the raspberry fbset/tvservice fallback (v5 behavior)
        const xrandrDisplays = parseLinesLinuxDisplays(lines, depth);
        if (xrandrDisplays.length) {
          return await applyDrmInfo(await getWorkAreaLinux(xrandrDisplays));
        }
      } catch {}
    } catch {}
  } catch {}
  const drm = await drmDisplays();
  return await applyDrmInfo(drm.length ? drm : result);
};
