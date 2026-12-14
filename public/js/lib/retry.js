// A busy server answers 429 or 503 to a picture request ("try again in a few seconds").
// A picture that fails to load is therefore tried again a little later before we give up.
// Pure helper: the timer and the reload are given by the caller.

export const RETRY_DELAYS_MS = [2500, 6000];

/**
 * Returns a function to call on each load error: it answers `true` when a new try was planned
 * (call `reload` later), `false` when it is time to give up.
 */
export function createRetry({ reload, delays = RETRY_DELAYS_MS, wait = setTimeout, isCancelled = () => false }) {
  let attempt = 0;
  return function onError() {
    if (attempt >= delays.length) return false;
    const delay = delays[attempt];
    attempt += 1;
    wait(() => { if (!isCancelled()) reload(); }, delay);
    return true;
  };
}
