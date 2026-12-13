// The backend runs on Render's free tier, which sleeps after 15 minutes idle and
// takes up to about a minute to start again. While it starts, requests through the
// Vercel /api proxy time out or come back as 502/503/504 (often an HTML error page).
// These helpers tell that apart from a real error and wait for /api/health.

export const SERVER_WAKE_TIMEOUT_MS = 180000;
export const SERVER_WAKE_INTERVAL_MS = 3000;
// How long the health check may take before the app tells the user the server is waking.
export const SERVER_SLOW_AFTER_MS = 2000;
export const SERVER_WAKE_FAILED_MESSAGE =
  "The server didn't start in time. Please try again in a minute.";

/** True when an axios error means the backend isn't up yet (not a real answer from it). */
export function isServerWakingError(err) {
  if (!err) return false;
  if (err.code === 'ECONNABORTED' || err.code === 'ERR_NETWORK' || err.code === 'ETIMEDOUT') return true;
  const res = err.response;
  if (!res) return true;
  if (res.status === 502 || res.status === 503 || res.status === 504) return true;
  // Our API always answers in JSON; a 5xx that isn't JSON came from the proxy.
  return res.status >= 500 && (typeof res.data !== 'object' || res.data === null);
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const defaultTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (id) => clearInterval(id),
};

/**
 * Polls `check()` until it returns true or `timeoutMs` passes. `onWaiting` gets
 * { attempt, elapsedMs } before each pause so the UI can show progress.
 * Resolves true when the server is ready, false when it gave up.
 */
export async function waitForServer(check, {
  timeoutMs = SERVER_WAKE_TIMEOUT_MS,
  intervalMs = SERVER_WAKE_INTERVAL_MS,
  now = () => Date.now(),
  sleep = defaultSleep,
  onWaiting,
} = {}) {
  const start = now();
  for (let attempt = 1; ; attempt += 1) {
    try {
      if (await check()) return true;
    } catch {
      // Still starting; keep waiting.
    }
    const elapsedMs = now() - start;
    if (elapsedMs >= timeoutMs) return false;
    if (onWaiting) onWaiting({ attempt, elapsedMs });
    await sleep(intervalMs);
  }
}

/**
 * Runs `request()`. If it fails because the server is still starting, waits for
 * `check()` to pass and runs it once more. Real errors (like a wrong username)
 * are thrown straight away.
 */
export async function withServerWake(request, { check, ...options } = {}) {
  try {
    return await request();
  } catch (err) {
    if (!check || !isServerWakingError(err)) throw err;
    const ready = await waitForServer(check, options);
    if (!ready) {
      const timeoutError = new Error(SERVER_WAKE_FAILED_MESSAGE);
      timeoutError.serverAsleep = true;
      throw timeoutError;
    }
    return request();
  }
}

/**
 * Waits for `check()` like waitForServer, and once it has taken `slowAfterMs`
 * calls `onSlow({ elapsedMs })` right away and then every `tickMs` until it
 * settles. Lets the page show "waking up" a couple of seconds in, even while a
 * single health request is still hanging, instead of only after one fails.
 * Resolves true when the server is ready, false when it gave up.
 */
export async function monitorServerWake(check, {
  slowAfterMs = SERVER_SLOW_AFTER_MS,
  tickMs = 1000,
  now = () => Date.now(),
  timers = defaultTimers,
  onSlow,
  ...waitOptions
} = {}) {
  const start = now();
  let ticker = null;
  const tick = () => { if (onSlow) onSlow({ elapsedMs: now() - start }); };
  const delay = timers.setTimeout(() => {
    tick();
    ticker = timers.setInterval(tick, tickMs);
  }, slowAfterMs);
  try {
    return await waitForServer(check, { now, ...waitOptions });
  } finally {
    timers.clearTimeout(delay);
    if (ticker !== null) timers.clearInterval(ticker);
  }
}
