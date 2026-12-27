/**
 * A person pressed Reload once, and once is enough: however long the download takes, the banner
 * says it did not finish only when nothing arrives any more or the worker is thrown away twice.
 * The whole install used to have 30 s; on an ordinary line it needed about that, so the banner
 * failed near its end and Try again found the worker already installed.
 *
 * The service worker container is a stand-in (fake-worker-container.ts): jsdom has none.
 * scripts/check-pwa-update-slow-line.mjs runs the same against the built worker in Chromium.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TIMEOUT } from '@/lib/timeout-constants';
import { reloadIntoTheNewWorker } from '../apply-waiting-update';
import { holdReload } from '../reload-safety';
import { tellUpdateProgress } from '../update-progress';
import { onePress, SECOND, TOTAL, type OnePress } from './one-press-kit';

describe('one press, a slow download', () => {
  let p: OnePress;
  beforeEach((): void => { p = onePress(); });
  afterEach((): Promise<void> => p.end());

  it('bytes trickling in for 90 s, then installed: one reload, and never a failure', async () => {
    await p.press();
    for (let s: number = 1; s <= 90; s += 1) {
      p.count(s * 100_000);
      await p.after(SECOND);
    }
    expect(p.reloads()).toBe(0);
    p.f.finishInstall();
    await p.after(0);
    expect(p.reloads()).toBe(1);
    expect(p.saidFailed()).toBe(0);
  });

  it('nothing arriving any more: said 30 s after the last new byte, however often the same count is repeated', async () => {
    await p.press();
    p.count(1_000);
    await p.after(20 * SECOND);
    p.count(2_000);
    for (let s: number = 0; s < 29; s += 1) {
      p.count(2_000);
      await p.after(SECOND);
    }
    expect(p.saidFailed()).toBe(0);
    await p.after(SECOND);
    expect(p.saidFailed()).toBe(1);
    expect(p.reloads()).toBe(0);
  });

  it('said to have failed, and then it installs: reloads without a press', async () => {
    await p.press();
    p.count(1_000);
    await p.after(TIMEOUT.SW_DOWNLOAD_STALL_MS);
    expect(p.saidFailed()).toBe(1);
    await p.after(60 * SECOND);
    p.f.finishInstall();
    await p.after(0);
    expect(p.f.log).toEqual(['update', 'skip-waiting', 'controllerchange', 'reload']);
  });

  it('failed, put away, and then it installs: nothing is taken from the person', async () => {
    await p.press();
    p.count(1_000);
    await p.after(TIMEOUT.SW_DOWNLOAD_STALL_MS);
    tellUpdateProgress({ kind: 'reset' });
    p.f.finishInstall();
    await p.after(0);
    expect(p.reloads()).toBe(0);
  });

  it('a worker that counts nothing, and one that has it all and is storing it, get five minutes', async () => {
    for (const heard of [(): void => undefined, (): void => p.count(TOTAL)]) {
      await p.press();
      heard();
      await p.after(TIMEOUT.SW_INSTALL_UNCOUNTED_MS - 1);
      expect(p.saidFailed()).toBe(0);
    }
    await p.after(1);
    expect(p.saidFailed()).toBe(1);
  });

  it('a slow hand-over is waited for, not failed', async () => {
    p.f.handOver.afterMs = 12 * SECOND;
    await p.press();
    p.f.finishInstall();
    await p.after(12 * SECOND);
    expect(p.saidFailed()).toBe(0);
    expect(p.reloads()).toBe(1);
  });

  it('a hand-over that waits out an old worker\'s 30 idle seconds is not a failed one', async () => {
    p.f.handOver.afterMs = 31 * SECOND;
    await p.press();
    p.f.finishInstall();
    await p.after(31 * SECOND);
    expect(p.saidFailed()).toBe(0);
    expect(p.reloads()).toBe(1);
  });

  it('a hand-over later still is taken when it comes', async () => {
    p.f.handOver.afterMs = TIMEOUT.SW_TAKEOVER_MS + SECOND;
    await p.press();
    p.f.finishInstall();
    await p.after(TIMEOUT.SW_TAKEOVER_MS);
    expect(p.saidFailed()).toBe(1);
    await p.after(SECOND);
    expect(p.reloads()).toBe(1);
  });

  it('a few bytes every 25 s for ten minutes: still moving, never failed', async () => {
    await p.press();
    for (let i: number = 1; i <= 24; i += 1) {
      p.count(i * 1_000);
      await p.after(25 * SECOND);
    }
    p.f.finishInstall();
    await p.after(0);
    expect([p.saidFailed(), p.reloads()]).toEqual([0, 1]);
  });

  it('a call begun while it downloads is not hung up', async () => {
    await p.press();
    const hangUp: () => void = holdReload('call');
    p.f.finishInstall();
    await p.after(60 * SECOND);
    expect(p.f.log).toEqual(['update']);
    hangUp();
    await p.after(0);
    expect(p.reloads()).toBe(1);

  });

  it('a call in progress at the press was the choice: it reloads', async () => {
    const hangUpLater: () => void = holdReload('call');
    await p.press();
    p.f.finishInstall();
    await p.after(0);
    expect(p.reloads()).toBe(1);
    hangUpLater();
  });

  it('the crashed screen, which can show no progress, reloads in 30 s even while the banner’s attempt waits', async () => {
    await p.press();
    const crashed: string[] = [];
    void reloadIntoTheNewWorker(p.f.container, (): void => { crashed.push('reload'); }, 'reload');
    for (let s: number = 1; s <= 30; s += 1) {
      p.count(s);
      await p.after(SECOND);
    }
    expect(crashed).toEqual(['reload']);
    expect(p.reloads()).toBe(0);
  });
});
