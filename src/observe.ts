import { get } from './get';

// polls get(valueObject) every `interval` ms (min 500) and calls back only when the data changed;
// returns the interval handle — stop observing with clearInterval(handle)
export const observe = (valueObject: { [key: string]: string }, interval: number, callback: (data: { [key: string]: any }) => void) => {
  if (typeof callback !== 'function') {
    return undefined;
  }
  // setInterval falls back to 1 ms above this max
  const ms = Math.min(Math.max(Number(interval) || 0, 500), 2147483647);
  let _data: { [key: string]: any } | null = null;
  let busy = false;
  return setInterval(() => {
    // skip the tick while the previous get() still runs: no pile-up, no older result after a newer one
    if (busy) {
      return;
    }
    busy = true;
    get(valueObject)
      .then((data) => {
        if (JSON.stringify(_data) !== JSON.stringify(data)) {
          _data = { ...data };
          callback(data);
        }
      })
      // a throwing callback must not end the process as an unhandled rejection
      .catch(() => {})
      .finally(() => {
        busy = false;
      });
  }, ms);
};
