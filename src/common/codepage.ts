import { DARWIN, execOptsWin, FREEBSD, LINUX, NETBSD, OPENBSD, WINDOWS } from './const';
import { execSync } from './exec';

let _codepage = '';

export const getCodepage = (): string => {
  if (WINDOWS) {
    if (!_codepage) {
      try {
        const stdout = execSync('chcp', execOptsWin);
        const lines = stdout.toString().split('\r\n');
        const parts = lines[0].split(':');
        _codepage = parts.length > 1 ? parts[1].replace('.', '').trim() : '';
      } catch {
        _codepage = '437';
      }
    }
    return _codepage;
  }
  if (LINUX || DARWIN || FREEBSD || NETBSD || OPENBSD) {
    if (!_codepage) {
      _codepage = (process.env.LANG || '').split('.')[1]?.trim() || 'UTF-8';
    }
    return _codepage;
  } else {
    return _codepage;
  }
};
