/**
 * A line that drops in the middle of an update and comes back: the update goes on by itself, from
 * what it had stored, and one press is still enough. A phone's does this many times a day. The banner
 * may say so meanwhile. What cannot be cured by a line that is back is said, and not asked for again.
 *
 * The service worker container is a stand-in (fake-worker-container.ts): jsdom has none.
 * scripts/check-pwa-update-slow-line.mjs drops a real server's connections in Chromium.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TIMEOUT } from '@/lib/timeout-constants';
import { holdReload } from '../reload-safety';
import { tellUpdateProgress, updateProgress, updateView } from '../update-progress';
import { onePress, SECOND, type OnePress } from './one-press-kit';

describe('one press, a line that drops', () => {
  let p: OnePress;
  beforeEach((): void => { p = onePress(); });
  afterEach((): Promise<void> => p.end());

  it('a worker thrown away once is asked for again, and what it kept still counts', async () => {
    await p.press();
    p.count(6_000_000);
    p.f.failInstall();
    await p.after(0);
    expect(p.f.update).toHaveBeenCalledTimes(2);
    expect(p.saidFailed()).toBe(0);
    p.count(0, 3_000_000);
    expect(updateView(updateProgress.get()).fraction).toBeCloseTo(2 / 3);
    p.f.finishInstall();
    await p.after(0);
    expect(p.reloads()).toBe(1);
  });

  it('thrown away twice: said, and not asked for a third time', async () => {
    await p.press();
    p.f.failInstall();
    await p.after(0);
    p.f.failInstall();
    await p.after(0);
    expect(p.f.update).toHaveBeenCalledTimes(2);
    expect(p.saidFailed()).toBe(1);
    expect(p.reloads()).toBe(0);
  });

  it('offline: said within seconds, thrown away or not', async () => {
    await p.press();
    p.count(1_000);
    p.online(false);
    await p.after(TIMEOUT.SW_DOWNLOAD_OFFLINE_MS);
    expect(p.saidFailed()).toBe(1);

    p.online(true);
    await p.press();
    p.online(false);
    p.f.failInstall();
    await p.after(0);
    expect(p.saidFailed()).toBe(2);
    expect(p.f.update, 'not asked for again with no connection').toHaveBeenCalledOnce();
  });

  it('offline for a moment, while a phone changes networks: not said', async () => {
    await p.press();
    p.count(1_000);
    p.online(false);
    await p.after(TIMEOUT.SW_DOWNLOAD_OFFLINE_MS - 1);
    p.online(true);
    await p.after(TIMEOUT.SW_DOWNLOAD_STALL_MS - 1);
    expect(p.saidFailed()).toBe(0);
  });

  it('the line drops half-way and comes back: goes on by itself with what it kept, and reloads once', async () => {
    await p.press();
    p.count(6_000_000);
    p.f.line.down = true;
    p.online(false);
    p.f.failInstall();
    await p.after(5 * 60 * SECOND);
    expect(p.saidFailed()).toBe(1);
    expect(p.f.update, 'nothing is asked while the browser says it is offline').toHaveBeenCalledOnce();
    p.f.line.down = false;
    p.online(true);
    await p.after(0);
    p.count(0, 3_000_000);
    expect(updateView(updateProgress.get())).toMatchObject({ failed: false, fraction: 6 / 9 });
    p.f.finishInstall();
    await p.after(0);
    expect([p.saidFailed(), p.reloads()]).toEqual([1, 1]);
  });

  it('it drops behind a hotspot, where the browser stays online: the same, asked every 15 s', async () => {
    await p.press();
    p.count(6_000_000);
    p.f.line.down = true;
    p.f.failInstall();
    await p.after(3 * 60 * SECOND);
    expect(p.saidFailed(), 'said once, not at every ask').toBe(1);
    p.f.line.down = false;
    await p.after(TIMEOUT.SW_ASK_AGAIN_EVERY_MS);
    expect(updateView(updateProgress.get()).failed, 'not said once it is under way again').toBe(false);
    p.f.finishInstall();
    await p.after(0);
    expect([p.saidFailed(), p.reloads()]).toEqual([1, 1]);
  });

  it('the requests hang while it is down, and then the bytes come: goes on without a press', async () => {
    await p.press();
    p.count(1_000);
    await p.after(60 * SECOND);
    expect(p.saidFailed()).toBe(1);
    p.count(2_000);
    p.count(3_000);
    expect(updateView(updateProgress.get()).failed).toBe(false);
    p.f.finishInstall();
    await p.after(0);
    expect([p.saidFailed(), p.reloads()]).toEqual([1, 1]);
  });

  it('a line that keeps dropping, each worker storing a little more: never failed', async () => {
    await p.press();
    for (const missing of [9_000_000, 7_000_000, 5_000_000, 3_000_000]) {
      p.count(1_000, missing);
      p.f.failInstall();
      await p.after(0);
    }
    p.f.finishInstall();
    await p.after(0);
    expect([p.saidFailed(), p.reloads()]).toEqual([0, 1]);
  });

  it('a build that will not install is not asked for over and over', async () => {
    await p.press();
    p.f.failInstall();
    await p.after(0);
    p.f.failInstall();
    await p.after(30 * 60 * SECOND);
    p.online(true);
    await p.after(0);
    expect(p.f.update).toHaveBeenCalledTimes(2);
  });

  it('put away while the line is down: it is not taken up again', async () => {
    await p.press();
    p.f.line.down = true;
    p.f.failInstall();
    await p.after(0);
    tellUpdateProgress({ kind: 'reset' });
    p.f.line.down = false;
    const askedByThen: number = p.f.update.mock.calls.length;
    await p.after(60 * SECOND);
    p.online(true);
    await p.after(0);
    expect(p.f.update).toHaveBeenCalledTimes(askedByThen);
    expect(p.reloads()).toBe(0);
  });

  it('a call begun after it was said to have failed is not hung up when it goes on', async () => {
    await p.press();
    p.count(1_000);
    await p.after(TIMEOUT.SW_DOWNLOAD_STALL_MS);
    const hangUp: () => void = holdReload('call');
    p.f.finishInstall();
    await p.after(60 * SECOND);
    expect(p.f.log).toEqual(['update']);
    hangUp();
    await p.after(0);
    expect(p.reloads()).toBe(1);
  });
});
