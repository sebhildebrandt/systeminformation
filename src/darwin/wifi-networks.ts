import { nextTick } from '../common';
import { airportProfile, darwinWifiSecurity } from '../common/darwin';
import { wifiFrequencyFromChannel, wifiQualityFromDB } from '../common/network';
import type { WifiNetworkData } from '../common/types';

const parseWifiNetworks = (interfaces: any) => {
  const result: WifiNetworkData[] = [];
  try {
    interfaces[0].spairport_airport_other_local_wireless_networks.forEach((wifiItem: any) => {
      const sm = darwinWifiSecurity(wifiItem.spairport_security_mode);
      const security: string[] = sm ? [sm] : [];
      const channel = Number.parseInt(`${wifiItem.spairport_network_channel}`.split(' ')[0], 10) || 0;
      const signalLevel = wifiItem.spairport_signal_noise || null;

      result.push({
        ssid: wifiItem._name || '',
        bssid: wifiItem.spairport_network_bssid || null,
        mode: wifiItem.spairport_network_phymode,
        channel,
        frequency: wifiFrequencyFromChannel(channel, `${wifiItem.spairport_network_channel}`.includes('6GHz')),
        signalLevel: signalLevel ? Number.parseInt(signalLevel, 10) : null,
        quality: wifiQualityFromDB(signalLevel),
        security,
        wpaFlags: [],
        rsnFlags: []
      });
    });
    return result;
  } catch {
    return result;
  }
};

export const wifiNetworks = async () => {
  await nextTick();
  try {
    return parseWifiNetworks((await airportProfile()).interfaces);
  } catch {
    return [];
  }
};
