/**
 * The field an app shows (`ui.text`): when the app hears of what is typed, when the person is told
 * it is saved, and what is left of it when the page ends. The clock is a hand-turned one; what is
 * kept goes through the real sealing, over a map in place of IndexedDB.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { DraftStorage } from '../text-drafts';
import { forgetTextDraftsOf, textDrafts, type TextDrafts } from '../text-drafts';
import { TextStore } from '../text-store';
import type { TextEvent } from '../../sdk/generated/TextEvent';
import type { TextShow } from '../../sdk/generated/TextShow';

const ALICE: bigint = 7n;
const APP: string = 'net.example.write';
const memory = (): { storage: DraftStorage; held: Map<string, unknown> } => {
  const held: Map<string, unknown> = new Map();
  return {
    held,
    storage: {
      get: async (k: string): Promise<unknown> => held.get(k),
      put: async (k: string, v: unknown): Promise<void> => { held.set(k, v); },
      delete: async (k: string): Promise<void> => { held.delete(k); },
      keys: async (prefix: string): Promise<string[]> => [...held.keys()].filter((k: string): boolean => k.startsWith(prefix)),
    },
  };
};

class Clock {
  private at: number = 0;
  private timers: { at: number; run: () => void }[] = [];
  readonly now = (): number => this.at;
  readonly after = (ms: number, run: () => void): (() => void) => {
    const timer: { at: number; run: () => void } = { at: this.at + ms, run };
    this.timers.push(timer);
    return (): void => { this.timers = this.timers.filter((t: { at: number }): boolean => t !== timer); };
  };
  pass(ms: number): void {
    for (let i: number = 0; i < ms; i += 1) {
      this.at += 1;
      const due: { at: number; run: () => void }[] = this.timers.filter((t: { at: number }): boolean => t.at <= this.at);
      this.timers = this.timers.filter((t: { at: number }): boolean => t.at > this.at);
      due.forEach((t: { run: () => void }): void => t.run());
    }
  }
}

const show = (over: Partial<TextShow>): TextShow => ({ label: 'Text of a.txt', text: 'one', placeholder: '', read_only: null, max_bytes: 100, keep: { name: 'f', base: 'v1' }, only_at: null, ...over });

let clock: Clock;
let heard: TextEvent[];
let failures: string[];
let drafts: TextDrafts;
let kept: ReturnType<typeof memory>;
const field = (by: string): TextStore => {
  const store: TextStore = new TextStore(by, clock, (what: string): void => { failures.push(what); });
  store.connect((e: TextEvent): void => { heard.push(e); }, drafts);
  return store;
};
/** The sealing is real, so a write takes a few turns of the event loop. */
const written = (): Promise<void> => new Promise((done: () => void): void => { setTimeout(done, 20); });

beforeEach((): void => {
  clock = new Clock();
  heard = [];
  failures = [];
  kept = memory();
  drafts = textDrafts(kept.storage, ALICE, APP);
});

describe('a text a person writes in', () => {
  it('is told to the app once they pause, and within a second when they do not', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({}));
    store.typed('one t');
    clock.pass(399);
    expect(heard).toEqual([]);
    clock.pass(1);
    expect(heard).toEqual([{ changed: { revision: 2 } }]);
    heard = [];
    for (let i: number = 0; i < 12; i += 1) { store.typed(`one ${i}`); clock.pass(100); }
    expect(heard.length).toBe(1);
  });

  it('is said to be saved only when what is there now is', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({}));
    store.typed('two');
    expect(store.snapshot().saved.kind).toBe('saving');
    store.typed('three');
    await store.port.TextMark({ state: { saved: { revision: 2, base: 'v2' } } });
    expect(store.snapshot().saved.kind).toBe('saving');
    await store.port.TextMark({ state: { saved: { revision: 3, base: 'v3' } } });
    expect(store.snapshot().saved.kind).toBe('saved');
  });

  it('stays "not saved", with its reason, while they go on typing', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({}));
    store.typed('two');
    await store.port.TextMark({ state: { unsaved: { why: 'You are offline.', actions: [{ id: 'retry', label: 'Try again' }] } } });
    store.typed('three');
    expect(store.snapshot().saved).toMatchObject({ kind: 'unsaved', why: 'You are offline.' });
    store.act('retry');
    expect(heard).toContainEqual({ action: { id: 'retry' } });
  });

  it('that is too long says by how much, is not handed over cut, and is saved once shorter', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({ max_bytes: 10 }));
    store.typed('ééééééé');
    clock.pass(400);
    expect(heard).toEqual([]);
    expect(store.snapshot().saved).toMatchObject({ kind: 'unsaved', why: 'This text is 4 bytes over the 10 bytes that can be saved. Make it shorter and it is saved.' });
    expect(await store.port.TextRead({})).toEqual({ refused: { limit: 'text' } });
    store.typed('é');
    clock.pass(400);
    expect(heard).toEqual([{ changed: { revision: 3 } }]);
    expect(store.snapshot().saved.kind).toBe('saving');
  });

  it('is not replaced by a text the app meant for an earlier one', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({}));
    store.typed('mine');
    expect(await store.port.TextShow(show({ text: 'theirs', only_at: 1 }))).toEqual({ refused: { policy: 'typed_since' } });
    expect(await store.port.TextRead({})).toEqual({ ok: { revision: 2, text: 'mine' } });
  });
});

describe('a page that ends', () => {
  it('leaves what was typed a quarter of a second before, and the next one hands it to the app', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({}));
    store.typed('one more line');
    clock.pass(250);
    await written();
    expect(await field('b').port.TextShow(show({}))).toEqual({ ok: { revision: 1, draft: { base: 'v1', text: 'one more line' } } });
    expect(failures).toEqual([]);
  });

  it('keeps at once what waits when the page says it is going', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({}));
    store.typed('x');
    store.keepNow();
    await written();
    expect(await drafts.read('f')).toEqual({ base: 'v1', text: 'x' });
  });

  it('leaves nothing once it was saved, not even sealed', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({}));
    store.typed('x');
    store.keepNow();
    await store.port.TextMark({ state: { saved: { revision: 2, base: 'v2' } } });
    await written();
    expect([...kept.held.keys()]).toEqual(['app-text:key']);
  });

  it('does not lose one window its text when another saves', async () => {
    const [one, two]: TextStore[] = [field('a'), field('b')];
    await one.port.TextShow(show({}));
    await two.port.TextShow(show({}));
    one.typed('from one');
    one.keepNow();
    await two.port.TextMark({ state: { saved: { revision: 1, base: 'v2' } } });
    await written();
    expect(await drafts.read('f')).toEqual({ base: 'v1', text: 'from one' });
  });

  it('keeps nothing in the clear, and nothing after the account signs out', async () => {
    const store: TextStore = field('a');
    await store.port.TextShow(show({}));
    store.typed('a secret');
    store.keepNow();
    await written();
    const [, record] = [...kept.held].find(([k]: [string, unknown]): boolean => k.includes('of:7')) ?? [];
    expect(new TextDecoder().decode((record as { sealed: ArrayBuffer }).sealed)).not.toContain('secret');
    await forgetTextDraftsOf(kept.storage, 70n);
    expect(await drafts.read('f')).not.toBeNull();
    await forgetTextDraftsOf(kept.storage, ALICE);
    expect(await drafts.read('f')).toBeNull();
  });
});
