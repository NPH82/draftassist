import { describe, it, expect, vi } from 'vitest';
import {
  isServerWakingError,
  waitForServer,
  withServerWake,
  monitorServerWake,
  SERVER_WAKE_FAILED_MESSAGE,
} from './serverWake';

const httpError = (status, data) => Object.assign(new Error(`status ${status}`), { response: { status, data } });

describe('isServerWakingError', () => {
  it('treats timeouts, network errors and missing responses as waking', () => {
    expect(isServerWakingError({ code: 'ECONNABORTED' })).toBe(true);
    expect(isServerWakingError({ code: 'ERR_NETWORK', response: { status: 0 } })).toBe(true);
    expect(isServerWakingError({ code: 'ETIMEDOUT' })).toBe(true);
    expect(isServerWakingError(new Error('socket hang up'))).toBe(true);
  });

  it('treats proxy gateway errors and non-JSON 5xx pages as waking', () => {
    expect(isServerWakingError(httpError(502, { error: 'x' }))).toBe(true);
    expect(isServerWakingError(httpError(503, {}))).toBe(true);
    expect(isServerWakingError(httpError(504, '<html>'))).toBe(true);
    expect(isServerWakingError(httpError(500, 'An error occurred'))).toBe(true);
    expect(isServerWakingError(httpError(500, null))).toBe(true);
  });

  it('does not treat real answers from the API as waking', () => {
    expect(isServerWakingError(null)).toBe(false);
    expect(isServerWakingError(httpError(404, { error: 'Sleeper username not found' }))).toBe(false);
    expect(isServerWakingError(httpError(401, { error: 'Enter your Sleeper password' }))).toBe(false);
    expect(isServerWakingError(httpError(500, { error: 'boom' }))).toBe(false);
  });
});

describe('waitForServer', () => {
  it('resolves true once the check passes and reports progress', async () => {
    let clock = 0;
    const check = vi.fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const onWaiting = vi.fn();
    const sleep = vi.fn(async (ms) => { clock += ms; });
    const ready = await waitForServer(check, { now: () => clock, sleep, onWaiting, intervalMs: 1000 });
    expect(ready).toBe(true);
    expect(check).toHaveBeenCalledTimes(3);
    expect(onWaiting).toHaveBeenNthCalledWith(1, { attempt: 1, elapsedMs: 0 });
    expect(onWaiting).toHaveBeenNthCalledWith(2, { attempt: 2, elapsedMs: 1000 });
  });

  it('gives up after the timeout', async () => {
    let clock = 0;
    const sleep = async (ms) => { clock += ms; };
    const ready = await waitForServer(async () => false, { now: () => clock, sleep, timeoutMs: 3000, intervalMs: 1000 });
    expect(ready).toBe(false);
  });

  it('works without onWaiting and with the default sleep', async () => {
    let calls = 0;
    const ready = await waitForServer(async () => { calls += 1; return calls > 1; }, { intervalMs: 1 });
    expect(ready).toBe(true);
  });
});

describe('withServerWake', () => {
  it('returns the first result when the request works', async () => {
    const check = vi.fn();
    await expect(withServerWake(async () => 'ok', { check })).resolves.toBe('ok');
    expect(check).not.toHaveBeenCalled();
  });

  it('waits for the server and retries once after a waking error', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(httpError(504, '<html>'))
      .mockResolvedValueOnce('logged in');
    const result = await withServerWake(request, { check: async () => true, sleep: async () => {} });
    expect(result).toBe('logged in');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('throws real errors straight away', async () => {
    const err = httpError(404, { error: 'Sleeper username not found' });
    await expect(withServerWake(async () => { throw err; }, { check: async () => true })).rejects.toBe(err);
  });

  it('throws when no check is given', async () => {
    const err = { code: 'ECONNABORTED' };
    await expect(withServerWake(async () => { throw err; })).rejects.toBe(err);
  });

  it('throws a clear error when the server never starts', async () => {
    let clock = 0;
    const promise = withServerWake(async () => { throw { code: 'ECONNABORTED' }; }, {
      check: async () => false,
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
      timeoutMs: 2000,
      intervalMs: 1000,
    });
    await expect(promise).rejects.toMatchObject({ message: SERVER_WAKE_FAILED_MESSAGE, serverAsleep: true });
  });
});

const manualTimers = () => {
  const t = {
    timeout: null, interval: null, cleared: [],
    setTimeout: (fn) => { t.timeout = fn; return 'timeout-id'; },
    clearTimeout: (id) => { t.cleared.push(id); },
    setInterval: (fn) => { t.interval = fn; return 'interval-id'; },
    clearInterval: (id) => { t.cleared.push(id); },
  };
  return t;
};

describe('monitorServerWake', () => {
  it('reports progress once the check is slow, then stops when it passes', async () => {
    let clock = 0;
    let finish;
    const check = () => new Promise((resolve) => { finish = resolve; });
    const timers = manualTimers();
    const onSlow = vi.fn();
    const promise = monitorServerWake(check, { now: () => clock, timers, onSlow });
    clock = 2000;
    timers.timeout();
    clock = 3000;
    timers.interval();
    finish(true);
    expect(await promise).toBe(true);
    expect(onSlow).toHaveBeenCalledTimes(2);
    expect(onSlow).toHaveBeenNthCalledWith(1, { elapsedMs: 2000 });
    expect(onSlow).toHaveBeenNthCalledWith(2, { elapsedMs: 3000 });
    expect(timers.cleared).toEqual(['timeout-id', 'interval-id']);
  });

  it('says nothing when the server answers quickly', async () => {
    const timers = manualTimers();
    const onSlow = vi.fn();
    expect(await monitorServerWake(async () => true, { timers, onSlow })).toBe(true);
    expect(onSlow).not.toHaveBeenCalled();
    expect(timers.cleared).toEqual(['timeout-id']);
  });

  it('works without a progress callback and resolves false when it gives up', async () => {
    let clock = 0;
    const timers = manualTimers();
    const promise = monitorServerWake(async () => { timers.timeout(); return false; }, {
      now: () => clock, timers, timeoutMs: 1000, intervalMs: 1000,
      sleep: async (ms) => { clock += ms; },
    });
    expect(await promise).toBe(false);
    expect(timers.cleared).toEqual(['timeout-id', 'interval-id']);
  });

  it('uses real timers by default', async () => {
    const onSlow = vi.fn();
    const check = () => new Promise((resolve) => setTimeout(() => resolve(true), 40));
    expect(await monitorServerWake(check, { slowAfterMs: 0, tickMs: 5, onSlow })).toBe(true);
    expect(onSlow.mock.calls.length > 0).toBe(true);
  });
});
