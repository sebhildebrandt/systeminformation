import { getValue, nextTick } from '../common';
import { execOptsWin } from '../common/const';
import { execSave } from '../common/exec';
import { parseDefaultRoutes, ps } from '../common/windows';

export const networkGatewayDefault = async (): Promise<string> => {
  await nextTick();
  const { stdout } = await execSave('netstat -r', execOptsWin);
  let result = parseDefaultRoutes(stdout).find((route) => route.gateway.includes('.'))?.gateway || '';
  if (!result) {
    try {
      const data = await ps.exec("Get-CimInstance -ClassName Win32_IP4RouteTable | Where-Object { $_.Destination -eq '0.0.0.0' -and $_.Mask -eq '0.0.0.0' }");
      const lineParts = String(data || '').split('\r\n');
      if (lineParts.length > 1) {
        result = getValue(lineParts, 'NextHop');
      }
    } catch {}
  }
  return result;
};
