import { Resolver } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIPv4, isIPv6 } from 'node:net';

export const checkWebsite = (url: string, timeout = 5000) => {
  const client = url.startsWith('https:') || url.indexOf(':443/') > 0 || url.indexOf(':8443/') > 0 ? https : http;
  const t = Date.now();
  return new Promise<{ url: string; statusCode: number; ok: boolean; message: string; ms: number }>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (statusCode: number, message: string) => {
      clearTimeout(timer);
      resolve({ url, statusCode, ok: statusCode >= 200 && statusCode <= 399, message, ms: Date.now() - t });
    };
    try {
      // the status line is all we need: never download the body (large files, endless streams)
      const request = client
        .get(url, (res: any) => {
          done(res.statusCode, res.statusMessage);
          res.destroy();
        })
        .on('error', (e: any) => done(404, e.message));
      // overall deadline - the socket timeout alone never fires while a server keeps sending
      timer = setTimeout(() => {
        request.destroy();
        done(408, 'Request Timeout');
      }, timeout);
    } catch (e: any) {
      // client.get() throws synchronously on invalid URLs
      done(404, e.message);
    }
  });
};

// OpenDNS resolves myip.opendns.com to the address of the querying client
const dnsPublicIp = (family: 4 | 6, timeout: number) =>
  new Promise<string>((resolve) => {
    const resolver = new Resolver({ timeout, tries: 1 });
    try {
      resolver.setServers([family === 4 ? '208.67.222.222' : '2620:119:35::35']);
    } catch {
      return resolve('');
    }
    const done = (err: any, addresses: string[]) => resolve(!err && addresses?.length ? addresses[0] : '');
    if (family === 4) {
      resolver.resolve4('myip.opendns.com', done);
    } else {
      resolver.resolve6('myip.opendns.com', done);
    }
  });

// fallback for networks blocking external DNS resolvers
const webPublicIp = (family: 4 | 6, timeout: number) =>
  new Promise<string>((resolve) => {
    const request = https
      .get(family === 4 ? 'https://api.ipify.org' : 'https://api6.ipify.org', { family }, (res: any) => {
        let body = '';
        res.on('data', (chunk: any) => {
          body += chunk;
          // the reply is a plain IP address - anything longer is not what we asked for
          if (body.length > 64) {
            request.destroy();
            resolve('');
          }
        });
        res.on('end', () => resolve(res.statusCode === 200 ? body.trim() : ''));
      })
      .on('error', () => resolve(''))
      .setTimeout(timeout, () => {
        request.destroy();
        resolve('');
      });
  });

export const publicIp = async (timeout = 5000) => {
  const t = Date.now();
  const valid = (family: 4 | 6, ip: string) => ((family === 4 ? isIPv4(ip) : isIPv6(ip)) ? ip : '');
  const lookup = async (family: 4 | 6) => valid(family, await dnsPublicIp(family, timeout)) || valid(family, await webPublicIp(family, timeout));
  const [ip4, ip6] = await Promise.all([lookup(4), lookup(6)]);
  return { ip4, ip6, ms: Date.now() - t };
};
