import { nextTick } from '../common';
import { sanitizeShellString } from '../common/security';
import type { WifiInterfaceData } from '../common/types';
import { interfaceListLinux, nmiDeviceLinux } from './wifi-connections';

export const wifiInterfaces = async () => {
  await nextTick();
  const result: WifiInterfaceData[] = [];
  const interfaces = await interfaceListLinux();
  for (const interfaceDetail of interfaces) {
    const networkInterface = sanitizeShellString(interfaceDetail.networkInterface, true);
    const nmiDetails = await nmiDeviceLinux(networkInterface);
    result.push({
      id: `${interfaceDetail.id}`,
      iface: interfaceDetail.networkInterface,
      networkInterface: interfaceDetail.networkInterface,
      model: nmiDetails.product ? nmiDetails.product : null,
      vendor: nmiDetails.vendor ? nmiDetails.vendor : null,
      mac: interfaceDetail.mac
    });
  }
  return result;
};
