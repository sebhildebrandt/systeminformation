import { networkInterfaces as osNetworkInterfaces } from 'node:os';
import { nextTick } from '../common';
import { execOptsWin } from '../common/const';
import { exec } from '../common/exec';
import { parseDefaultRoutes } from '../common/windows';

export const getFirstExternalNetworkInterface = (interfaces: any) => {
  let ifacename = '';
  let ifacenameFirst = '';

  let scopeid = 9999;

  // fallback - "first" external interface (sorted by scopeid)
  for (const dev in interfaces) {
    (interfaces[dev] || []).forEach((details: any) => {
      if (details && details.internal === false) {
        ifacenameFirst = ifacenameFirst || dev; // fallback if no scopeid
        if (details.scopeid && details.scopeid < scopeid) {
          ifacename = dev;
          scopeid = details.scopeid;
        }
      }
    });
  }
  return ifacename || ifacenameFirst || '';
};

export const networkInterfaceDefault = async () => {
  await nextTick();
  const interfaces = osNetworkInterfaces();
  let ifacename = getFirstExternalNetworkInterface(interfaces);
  try {
    // https://www.inetdaemon.com/tutorials/internet/ip/routing/default_route.shtml
    const { stdout } = await exec('netstat -r', execOptsWin);
    const defaultIp = parseDefaultRoutes(stdout)[0]?.ip;
    if (defaultIp) {
      for (const dev in interfaces) {
        (interfaces[dev] || []).forEach((details) => {
          if (details?.address && details.address === defaultIp) {
            ifacename = dev;
          }
        });
      }
    }
  } catch {}
  return ifacename;
};
