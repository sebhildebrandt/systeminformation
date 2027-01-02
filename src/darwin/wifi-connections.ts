import { nextTick } from '../common';
import { airportProfile, darwinWifiSecurity } from '../common/darwin';
import { wifiFrequencyFromChannel, wifiQualityFromDB } from '../common/network';
import type { WifiConnectionData } from '../common/types';

export const wifiConnections = async () => {
  await nextTick();

  const result: WifiConnectionData[] = [];

  try {
    const { services, interfaces } = await airportProfile();
    const networkWifiObj = services.find((item: any) => {
      return item.hardware === 'AirPort';
    });
    const airportWifiObj = interfaces[0].spairport_current_network_information;

    const channel = Number.parseInt(`${airportWifiObj.spairport_network_channel}`.split(' ')[0], 10) || 0;
    const signalLevel = airportWifiObj.spairport_signal_noise || null;

    const security = darwinWifiSecurity(airportWifiObj.spairport_security_mode);

    result.push({
      id: networkWifiObj._name || 'Wi-Fi',
      iface: networkWifiObj.interface || '',
      networkInterface: networkWifiObj.interface || '',
      model: networkWifiObj.hardware || '',
      ssid: airportWifiObj._name || '',
      bssid: airportWifiObj.spairport_network_bssid || '',
      channel,
      frequency: wifiFrequencyFromChannel(channel, `${airportWifiObj.spairport_network_channel}`.includes('6GHz')),
      type: airportWifiObj.spairport_network_phymode || '802.11',
      security,
      signalLevel: signalLevel ? Number.parseInt(signalLevel, 10) : null,
      quality: wifiQualityFromDB(signalLevel),
      txRate: airportWifiObj.spairport_network_rate || null,
      // macOS exposes only the transmit rate without root
      rxRate: null
    });
  } catch {}
  return result;
};
