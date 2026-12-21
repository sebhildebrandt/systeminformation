import { ANDROID, DARWIN, FREEBSD, LINUX, NETBSD, OPENBSD, WINDOWS } from './common/const';
export const networkGatewayDefault = async (): Promise<string> => {
  switch (true) {
    case LINUX || ANDROID:
      return (await import('./linux/network-gateway-default.js')).networkGatewayDefault();
    // route(8) is the same on macOS and the BSDs, there is no ip(8)
    case DARWIN || FREEBSD || NETBSD || OPENBSD:
      return (await import('./darwin/network-gateway-default.js')).networkGatewayDefault();
    case WINDOWS:
      return (await import('./windows/network-gateway-default.js')).networkGatewayDefault();
    default:
      return '';
  }
};
