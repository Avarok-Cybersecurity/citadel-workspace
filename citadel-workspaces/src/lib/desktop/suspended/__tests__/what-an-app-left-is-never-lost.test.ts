/** Suspended apps through one browser's stores: kept sealed, taken up by one instance at a time, agreed between tabs, gone only when asked. */
import { describe, expect, it } from 'vitest';
import type { SuspendedApps, AppOf, HeldEntry } from '../suspended-apps';
import { forgetSuspendedOf } from '../suspended-apps';
import { Browser, windowAt } from './suspended-rig';

const ME: bigint = 7n;
const NOTE: AppOf = { appId: 'net.note', appName: 'Notepad', appVersion: '1' };
const kept = (text: string): { version: number; bytes: Uint8Array } => ({ version: 1, bytes: new TextEncoder().encode(text) });
const words = (h: HeldEntry): string | null => (h.found === null ? null : new TextDecoder().decode(h.found.kept?.bytes));
const left = async (apps: SuspendedApps, id: number, text: string): Promise<HeldEntry> => {
  const h: HeldEntry = await apps.claim(NOTE, () => windowAt(id));
  await h.keep(kept(text), '1 line not saved', null);
  return h;
};

describe('what an app left', () => {
  it('is what the next instance in that window starts from, also after the page', async () => {
    const browser: Browser = new Browser();
    (await left(browser.tab(ME), 3, 'milk')).release();
    const later: HeldEntry = await browser.tab(ME).claim({ ...NOTE, appVersion: '2' }, () => windowAt(3));
    expect([words(later), later.found?.appVersion]).toEqual(['milk', '1']);
    expect(words(await browser.tab(ME).claim(NOTE, () => windowAt(4)))).toBeNull();
  });

  it('is stored sealed, and is the account’s alone', async () => {
    const browser: Browser = new Browser();
    (await left(browser.tab(ME), 3, 'a very private note')).release();
    const all: string = [...browser.kept.values()].map((v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x instanceof ArrayBuffer ? new TextDecoder('latin1').decode(x) : x))).join();
    expect(all).not.toContain('private');
    const other: SuspendedApps = browser.tab(8n);
    await other.ready;
    expect(other.snapshot().entries).toEqual([]);
  });

  it('runs in one tab at a time, and the other tab is told when it stops', async () => {
    const browser: Browser = new Browser();
    const [one, two]: [SuspendedApps, SuspendedApps] = [browser.tab(ME), browser.tab(ME)];
    const first: HeldEntry = await left(one, 3, 'milk');
    const second: HeldEntry = await two.claim(NOTE, () => windowAt(3));
    expect(second.found).toBeNull();
    expect(second.id).not.toBe(first.id);
    expect(two.snapshot().running.has(first.id)).toBe(true);
    first.release();
    await expect.poll(() => two.snapshot().running.has(first.id)).toBe(false);
    expect(two.snapshot().entries.map((e) => e.id)).toEqual([first.id]);
  });

  it('is waited for while the instance before is on its way out', async () => {
    const browser: Browser = new Browser();
    const apps: SuspendedApps = browser.tab(ME);
    const before: HeldEntry = await apps.claim(NOTE, () => windowAt(3));
    let stop: () => void = (): void => undefined;
    apps.expect(new Promise<void>((done): void => { stop = done; }), () => windowAt(3));
    const next: Promise<HeldEntry> = apps.claim(NOTE, () => windowAt(3));
    await before.keep(kept('late words'), '', null);
    before.release();
    stop();
    expect(words(await next)).toBe('late words');
  });

  it('comes back in the window it is put in', async () => {
    const apps: SuspendedApps = new Browser().tab(ME);
    const h: HeldEntry = await left(apps, 3, 'milk');
    h.release();
    void apps.put(h.id, { desk: 'd2', id: 9 });
    expect(words(await apps.claim(NOTE, () => windowAt(9, { place: { desk: 'd2', id: 9 } })))).toBe('milk');
  });

  it('goes only when its instance stopped cleanly, or the person throws it away', async () => {
    const browser: Browser = new Browser();
    const apps: SuspendedApps = browser.tab(ME);
    const [a, b]: [HeldEntry, HeldEntry] = [await left(apps, 1, 'a'), await left(apps, 2, 'b')];
    await a.clear();
    expect(apps.snapshot().entries.map((e) => e.id)).toEqual([b.id]);
    b.release();
    await apps.drop(apps.snapshot().entries[0]);
    expect(apps.snapshot().entries).toEqual([]);
    expect([...browser.kept.keys()].filter((k) => k.includes(':of:'))).toEqual([]);
  });

  it('says to its asker when it could not be written, and keeps what was there', async () => {
    const browser: Browser = new Browser();
    const apps: SuspendedApps = browser.tab(ME);
    const h: HeldEntry = await left(apps, 1, 'a');
    browser.refuses = true;
    await expect(h.keep(kept('ab'), '', null)).rejects.toThrow('no room');
    browser.refuses = false;
    await h.keep(kept('abc'), '', null);
    h.release();
    expect(words(await apps.claim(NOTE, () => windowAt(1)))).toBe('abc');
  });

  it('names what went wrong only where something is kept', async () => {
    const apps: SuspendedApps = new Browser().tab(ME);
    expect(await (await apps.claim(NOTE, () => windowAt(1))).trouble('late')).toBe(false);
    const h: HeldEntry = await left(apps, 2, 'a');
    expect(await h.trouble('late')).toBe(true);
    expect(apps.snapshot().entries[0].trouble).toBe('late');
  });

  it('follows its window to another desktop and onto a file', async () => {
    const apps: SuspendedApps = new Browser().tab(ME);
    let at: ReturnType<typeof windowAt> = windowAt(1);
    const h: HeldEntry = await apps.claim(NOTE, () => at);
    await h.keep(kept('a'), '', null);
    at = windowAt(1, { place: { desk: 'd2', id: 5 }, file: '/x/a.txt' });
    await apps.follow();
    expect(apps.snapshot().entries[0]).toMatchObject({ place: { desk: 'd2', id: 5 }, file: '/x/a.txt' });
  });

  it('is gone from this browser when the account signs out', async () => {
    const browser: Browser = new Browser();
    (await left(browser.tab(ME), 1, 'a')).release();
    (await left(browser.tab(8n), 1, 'b')).release();
    await forgetSuspendedOf(browser.storage, ME);
    const [mine, other]: [SuspendedApps, SuspendedApps] = [browser.tab(ME), browser.tab(8n)];
    await Promise.all([mine.ready, other.ready]);
    expect([mine.snapshot().entries.length, other.snapshot().entries.length]).toEqual([0, 1]);
  });
});
