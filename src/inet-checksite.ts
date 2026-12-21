import { nextTick } from './common';
import { checkWebsite } from './common/internet';
import type { InetChecksiteData } from './common/types';

// http / https only, a URL without scheme means http (e.g. 'google.com'). No shell is involved
// (http.get), so query, encoding and case of the URL are kept
const parseCheckUrl = (url: unknown) => {
  if (typeof url !== 'string' || !url.trim()) {
    return null;
  }
  const value = url.trim();
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) && value.includes('://') ? value : `http://${value}`);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null;
  } catch {
    return null;
  }
};

export const inetCheckSite = async (url: string): Promise<InetChecksiteData> => {
  await nextTick();
  const given = typeof url === 'string' ? url : '';
  const parsed = parseCheckUrl(url);
  if (!parsed) {
    return { url: given, ok: false, status: 404, ms: 0 };
  }
  const res = await checkWebsite(parsed.href);
  return { url: given, ok: res.ok, status: res.statusCode, ms: res.ms };
};

/** @deprecated use inetCheckSite() */
export const inetChecksite = inetCheckSite;
