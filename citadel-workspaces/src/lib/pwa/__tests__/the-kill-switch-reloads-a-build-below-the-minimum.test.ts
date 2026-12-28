/**
 * `/version.json` can name a minimum build (`minSeq`). A page running an older one reloads at
 * once, whether or not anyone is looking, waits up to a minute for what only it holds, and keeps what the user was typing; a page at or
 * above it is left alone.
 *
 * For a defect that must not keep running in tabs left open across the deploy that fixes it.
 * Nothing is mocked: the watch and the kill switch take their I/O as arguments, the drafts
 * are the real draft store, and the storage is jsdom's sessionStorage.
 */
import { afterEach, describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import { startVersionWatch, type VersionWatchIO } from '../version-watch';
import { KILL_SWITCH_KEY, runKillSwitch, type KillSwitchIO } from '../kill-switch';
import { checkedMinSeq, manifestForBuild } from '../version-manifest';
import { MIN_BUILD_SEQ } from '../min-build-seq';
import { DRAFT_HANDOFF_KEY, stashForReload, takeStashedDrafts } from '@/lib/chat/draft-handoff';
import { FILE_HANDOFF_KEY, UNSENT_HANDOFF_KEY } from '@/lib/chat/chat-carry';
import { fileChosenIn } from '@/lib/chat/chosen-files';
import { clearUnsentForTests, failUnsent, holdUnsent, releaseUnsent } from '@/lib/chat/unsent-messages';
import { holdReload } from '../reload-safety';
import { LAST_RESORT_WAIT_MS } from '../last-resort-reload';
import { clearAllDraftsForTests, saveDraft } from '@/lib/chat/draft-store';

const RUNNING_SEQ: number = 1_700_000_000;
const ENTRY: string = '/assets/index-aaaa1111.js';

const settle: () => Promise<void> = async (): Promise<void> => { for (let i: number = 0; i < 5; i += 1) await Promise.resolve(); };

function watchServing(manifest: unknown): { kills: () => number } {
  let kills: number = 0;
  const io: VersionWatchIO = {
    runningEntry: `https://bench.work.avarok.net${ENTRY}`,
    runningSeq: RUNNING_SEQ,
    origin: 'https://bench.work.avarok.net',
    intervalMs: 600_000,
    fetchManifest: async (): Promise<unknown> => manifest,
    isOnline: (): boolean => true,
    onWake: (): (() => void) => (): void => undefined,
    setInterval: (): unknown => 1,
    clearInterval: (): void => undefined,
    onNewDeploy: (): void => undefined,
    onKillSwitch: (): void => { kills += 1; },
  };
  startVersionWatch(io);
  return { kills: (): number => kills };
}

interface Recorded { io: KillSwitchIO; order: string[] }

function killSwitch(storage: Storage | null): Recorded {
  const order: string[] = [];
  return {
    order,
    io: {
      runningSeq: RUNNING_SEQ,
      storage,
      checkWorker: async (): Promise<void> => { order.push('check-worker'); },
      activateNewWorker: async (): Promise<boolean> => { order.push('activate-new-worker'); return true; },
      reload: (): void => { stashForReload(storage); order.push(`reload (drafts stashed: ${storage?.getItem(DRAFT_HANDOFF_KEY) !== null})`); },
      offerReload: (): void => { order.push('offer'); },
    },
  };
}

describe('the version watch', () => {
  it('pulls the kill switch for a minimum above the running build', async () => {
    const watch: { kills: () => number } = watchServing({ entry: ENTRY, seq: RUNNING_SEQ + 50, minSeq: RUNNING_SEQ + 1 });
    await settle();
    expect(watch.kills()).toBe(1);
  });

  it('does nothing for a minimum at or below it, or none', async () => {
    for (const manifest of [
      { entry: ENTRY, seq: RUNNING_SEQ, minSeq: RUNNING_SEQ },
      { entry: ENTRY, seq: RUNNING_SEQ + 50, minSeq: RUNNING_SEQ - 1 },
      { entry: ENTRY, seq: RUNNING_SEQ + 50 },
      { entry: ENTRY },
    ]) {
      const watch: { kills: () => number } = watchServing(manifest);
      await settle();
      expect(watch.kills(), JSON.stringify(manifest)).toBe(0);
    }
  });
});

describe('the kill switch', () => {
  beforeEach((): void => {
    clearAllDraftsForTests();
    window.sessionStorage.clear();
  });

  it('reloads into the new build with the drafts stashed', async () => {
    saveDraft('peer:alice', 'half a thought');
    const k: Recorded = killSwitch(window.sessionStorage);

    await runKillSwitch(k.io);

    expect(k.order).toEqual(['check-worker', 'activate-new-worker', 'reload (drafts stashed: true)']);
    expect(takeStashedDrafts(window.sessionStorage)).toEqual([['peer:alice', 'half a thought']]);
  });

  it('does not reload a second time for the same build: it asks instead', async () => {
    await runKillSwitch(killSwitch(window.sessionStorage).io);
    const again: Recorded = killSwitch(window.sessionStorage);

    await runKillSwitch(again.io);

    expect(again.order).toEqual(['offer']);
    expect(window.sessionStorage.getItem(KILL_SWITCH_KEY)).toBe(String(RUNNING_SEQ));
  });

  it('asks instead when there is no storage to remember the reload in', async () => {
    const k: Recorded = killSwitch(null);
    await runKillSwitch(k.io);
    expect(k.order).toEqual(['offer']);
  });

  it('still reloads when the worker cannot be updated first', async () => {
    const k: Recorded = killSwitch(window.sessionStorage);
    k.io.checkWorker = async (): Promise<void> => { throw new Error('no registration'); };
    const reload: Mock = vi.fn();
    k.io.reload = reload;

    await runKillSwitch(k.io);

    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('the minimum a build is deployed with', () => {
  it('is refused when it is not seconds or is above the build itself', () => {
    expect(checkedMinSeq(RUNNING_SEQ - 10, RUNNING_SEQ)).toBe(RUNNING_SEQ - 10);
    expect(() => checkedMinSeq(1.5, RUNNING_SEQ)).toThrow(/unix seconds/);
    expect(() => checkedMinSeq(RUNNING_SEQ + 1, RUNNING_SEQ)).toThrow(/above this build/);
  });

  it('this release ships one: a build made now carries it, so every older page reloads', () => {
    const now: number = Math.floor(Date.now() / 1000);
    expect(MIN_BUILD_SEQ).toBeGreaterThanOrEqual(1_794_768_948);
    const manifest: { minSeq?: number; seq: number } = JSON.parse(manifestForBuild(
      { 'index.js': { type: 'chunk', isEntry: true, facadeModuleId: '/src/index.html', fileName: 'assets/index-x.js' } } as never,
      '/', { seq: now, minSeq: checkedMinSeq(MIN_BUILD_SEQ, now) }, '0.13.0', 4.4,
    )) as { minSeq?: number; seq: number };
    expect(manifest.minSeq).toBe(MIN_BUILD_SEQ);
  });
});

describe('the kill switch, on a page that holds a message no agent has', () => {
  const hold = (): void => holdUnsent({
    id: 'u1', timestamp: 1, content: 'hello', messageType: 'text', reply_to: null, card: null,
    place: { cid: 7n, server: 'one.example', conversationKey: '42', chatName: 'Bob', path: '/messages?channel=42' },
  });
  beforeEach((): void => { vi.useFakeTimers(); clearUnsentForTests(); clearAllDraftsForTests(); window.sessionStorage.clear(); });
  afterEach((): void => { clearUnsentForTests(); vi.useRealTimers(); });

  it('waits for the message to go, then reloads', async () => {
    hold();
    const k: Recorded = killSwitch(window.sessionStorage);
    void runKillSwitch(k.io);
    await vi.advanceTimersByTimeAsync(LAST_RESORT_WAIT_MS / 2);
    expect(k.order).toEqual([]);
    releaseUnsent('u1');
    await vi.advanceTimersByTimeAsync(0);
    expect(k.order.at(-1)).toMatch(/^reload/);
    expect(window.sessionStorage.getItem(UNSENT_HANDOFF_KEY)).toBeNull();
  });

  it('carries a refused one after a minute at the most', async () => {
    hold();
    failUnsent('u1', 'refused');
    const k: Recorded = killSwitch(window.sessionStorage);
    void runKillSwitch(k.io);
    await vi.advanceTimersByTimeAsync(LAST_RESORT_WAIT_MS);
    expect(k.order.at(-1)).toMatch(/^reload/);
    expect(window.sessionStorage.getItem(UNSENT_HANDOFF_KEY)).toContain('hello');
  });

  it('does not reload where the tab\'s storage refuses the text: the banner stays', async () => {
    hold();
    const full: Storage = Object.assign(Object.create(window.sessionStorage) as Storage, {
      getItem: (): null => null, removeItem: (): void => undefined, setItem: (): void => { throw new DOMException('full', 'QuotaExceededError'); },
    });
    const k: Recorded = killSwitch(full);
    void runKillSwitch(k.io);
    await vi.advanceTimersByTimeAsync(LAST_RESORT_WAIT_MS);
    expect(k.order).toEqual(['offer']);
  });

  it('does not wait for a chosen file, which its chat asks for again', async () => {
    const release: () => void = fileChosenIn('7:42');
    const k: Recorded = killSwitch(window.sessionStorage);
    void runKillSwitch(k.io);
    await vi.advanceTimersByTimeAsync(0);
    release();
    expect(k.order.at(-1)).toMatch(/^reload/);
    expect(window.sessionStorage.getItem(FILE_HANDOFF_KEY)).toBe('["7:42"]');
  });

  it('nor does it reload over an upload only this page can finish', async () => {
    const release: () => void = holdReload('upload');
    const k: Recorded = killSwitch(window.sessionStorage);
    void runKillSwitch(k.io);
    await vi.advanceTimersByTimeAsync(LAST_RESORT_WAIT_MS);
    release();
    expect(k.order).toEqual(['offer']);
  });
});
