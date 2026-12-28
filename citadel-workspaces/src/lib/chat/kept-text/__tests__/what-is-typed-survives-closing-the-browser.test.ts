/**
 * What is typed and not sent, after the browser is closed and opened again. The keeper, its sealed
 * records and the chats' real memory; the browser's storage and its windows' locks are doubles that
 * outlive the page, for jsdom has neither.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { clearAllDraftsForTests, loadDraft, saveDraft, scopedDraftKey } from '../../draft-store';
import { editIn, keepEdit } from '../../unfinished-edits';
import { clearUnsentForTests, failUnsent, holdUnsent, releaseUnsent, unsentMessages, type UnsentMessage } from '../../unsent-messages';
import { chatMemory } from '../chat-memory';
import { keptRecords, type KeptTextStorage, type TextAccount } from '../kept-record';
import { textKeeper, type TextKeeper, type TextWindows } from '../text-keeper';

const HOME: TextAccount = { cid: 7n, server: 'home.example.com' };
const WORK: TextAccount = { cid: 7n, server: 'work.example.com' };

interface Browser { storage: KeptTextStorage; disk: Map<string, unknown>; open: Set<string>; seals: boolean }
interface Page { keeper: TextKeeper; close(): void; told: { kept: boolean; cannot: number; returned: number } }

function newBrowser(): Browser {
  const disk: Map<string, unknown> = new Map();
  const browser: Browser = {
    disk, open: new Set(), seals: true,
    storage: {
      get: async (key) => disk.get(key),
      put: async (key, value): Promise<void> => { if (!browser.seals) throw new Error('no storage here'); disk.set(key, value); },
      delete: async (key): Promise<void> => { disk.delete(key); },
      keys: async (prefix) => [...disk.keys()].filter((k: string): boolean => k.startsWith(prefix)),
    },
  };
  return browser;
}

/** `returned`: a reload of the window `name`, not a new one. */
function newPage(browser: Browser, name: string, returned: boolean = false): Page {
  browser.open.add(name);
  const told: Page['told'] = { kept: false, cannot: 0, returned: 0 };
  const windows: TextWindows = { self: async () => ({ name, returned }), open: async () => new Set(browser.open), exclusive: (step) => step() };
  const keeper: TextKeeper = textKeeper({
    records: keptRecords(browser.storage), windows, memory: chatMemory,
    onReturned: (): void => { told.returned += 1; }, onKept: (all: boolean): void => { told.kept = all; }, onCannot: (): void => { told.cannot += 1; },
  });
  return { keeper, told, close: (): void => { browser.open.delete(name); forgetMemory(); } };
}

function forgetMemory(): void {
  clearAllDraftsForTests();
  clearUnsentForTests();
  keepEdit(scopedDraftKey('chat'), null);
}

const message = (id: string, server: string): Parameters<typeof holdUnsent>[0] => ({
  id, timestamp: 1, content: 'on my way', messageType: 'text', reply_to: null, card: null,
  place: { cid: 7n, server, conversationKey: 'chat', chatName: 'Bob', path: '/chat' },
});

describe('what is typed and not sent', () => {
  let browser: Browser;
  beforeEach((): void => { browser = newBrowser(); instanceManager.setCid(7n); forgetMemory(); });

  it('is there again after the browser was closed: a draft, an edit and a message, none sent by itself', async () => {
    const page: Page = newPage(browser, 'one');
    await page.keeper.open(HOME);
    saveDraft('chat', 'half a thou');
    keepEdit(scopedDraftKey('other'), { message: { id: 'm1', content: 'at 5', message_type: 'text' }, text: 'at 6' });
    holdUnsent(message('u1', HOME.server));
    holdUnsent(message('u2', HOME.server));
    failUnsent('u2', 'No agent');
    await page.keeper.changed();
    expect(page.told.kept).toBe(true);
    page.close();
    keepEdit(scopedDraftKey('other'), null);

    const again: Page = newPage(browser, 'two');
    await again.keeper.open(HOME);
    expect([loadDraft('chat'), editIn(scopedDraftKey('other'))?.text, again.told.returned]).toEqual(['half a thou', 'at 6', 1]);
    expect(unsentMessages.get().map((m: UnsentMessage) => [m.id, m.state, m.unconfirmed])).toEqual([['u2', 'failed', false], ['u1', 'failed', true]]);
    keepEdit(scopedDraftKey('other'), null);
  });

  it('is nowhere in the clear', async () => {
    const page: Page = newPage(browser, 'one');
    await page.keeper.open(HOME);
    saveDraft('chat', 'secretword');
    await page.keeper.changed();
    const record: { sealed: ArrayBuffer } = browser.disk.get('kept-text:of:7@home.example.com:12400') as { sealed: ArrayBuffer };
    expect(new TextDecoder('latin1').decode(record.sealed)).not.toContain('secretword');
    const key: CryptoKey = browser.disk.get('kept-text:key') as CryptoKey;
    expect(key.extractable).toBe(false);
  });

  it('is not another workspace’s, under the same number too, nor another account’s', async () => {
    const page: Page = newPage(browser, 'one');
    await page.keeper.open(HOME);
    saveDraft('chat', 'for home');
    await page.keeper.changed();
    // The same window goes on as the other account.
    await page.keeper.open(WORK);
    expect(loadDraft('chat')).toBe('');
    page.close();

    const other: Page = newPage(browser, 'two');
    await other.keeper.open(WORK);
    await other.keeper.open({ cid: 8n, server: HOME.server });
    expect(loadDraft('chat')).toBe('');
    // Moved to the other account's place, it still does not open.
    browser.disk.set('kept-text:of:7@work.example.com:12400', browser.disk.get('kept-text:of:7@home.example.com:12400'));
    expect(await keptRecords(browser.storage).load(WORK)).toEqual([]);
    await other.keeper.open(HOME);
    expect(loadDraft('chat')).toBe('for home');
  });

  it('is gone once it was sent, cleared or signed out', async () => {
    const page: Page = newPage(browser, 'one');
    await page.keeper.open(HOME);
    saveDraft('chat', 'typed');
    holdUnsent(message('u1', HOME.server));
    await page.keeper.changed();
    saveDraft('chat', '');
    releaseUnsent('u1');
    await page.keeper.changed();
    expect([...browser.disk.keys()]).toEqual(['kept-text:key']);

    saveDraft('chat', 'typed again');
    await page.keeper.changed();
    await page.keeper.forget(HOME);
    expect([[...browser.disk.keys()], loadDraft('chat')]).toEqual([['kept-text:key'], '']);
    // What is typed on after the sign-out is of no account here.
    saveDraft('chat', 'and more');
    await page.keeper.changed();
    expect([[...browser.disk.keys()], page.told.kept]).toEqual([['kept-text:key'], false]);
  });

  it('stays with the window that has it while that is open, and the other’s is not overwritten', async () => {
    const one: Page = newPage(browser, 'one');
    await one.keeper.open(HOME);
    holdUnsent(message('u1', HOME.server));
    saveDraft('chat', 'in one');
    await one.keeper.changed();
    forgetMemory(); // another window's memory from here on

    const two: Page = newPage(browser, 'two');
    await two.keeper.open(HOME);
    expect([unsentMessages.get(), loadDraft('chat')]).toEqual([[], '']);
    saveDraft('chat', 'in two');
    await two.keeper.changed();
    browser.open.delete('one');
    two.close();

    const three: Page = newPage(browser, 'three');
    await three.keeper.open(HOME);
    expect([unsentMessages.get().length, loadDraft('chat')]).toEqual([1, 'in two']);
    // The older text of that chat waits until the box is free.
    three.close();
    const items: readonly { text: string }[] = await keptRecords(browser.storage).load(HOME);
    expect(items.map((i) => i.text)).toContain('in one');
  });

  it('comes back after a reload that carried nothing', async () => {
    const page: Page = newPage(browser, 'one');
    await page.keeper.open(HOME);
    saveDraft('chat', 'typed');
    await page.keeper.changed();
    forgetMemory();
    await newPage(browser, 'one', true).keeper.open(HOME);
    expect(loadDraft('chat')).toBe('typed');
  });

  it('does not come back when it was cleared just before its account is opened again', async () => {
    const page: Page = newPage(browser, 'one', true);
    await page.keeper.open(HOME);
    saveDraft('chat', 'typed');
    await page.keeper.changed();
    saveDraft('chat', '');
    await page.keeper.open(HOME);
    expect([loadDraft('chat'), [...browser.disk.keys()]]).toEqual(['', ['kept-text:key']]);
  });

  it('is kept anew for an account that signed out in the middle of a save and in again', async () => {
    const page: Page = newPage(browser, 'one');
    await page.keeper.open(HOME);
    saveDraft('chat', 'typed');
    const saving: Promise<void> = page.keeper.changed();
    await Promise.resolve();
    await page.keeper.forget(HOME);
    await saving;
    expect([...browser.disk.keys()].filter((k: string): boolean => k !== 'kept-text:key')).toEqual([]);
    await page.keeper.open(HOME);
    saveDraft('chat', 'typed');
    await page.keeper.changed();
    expect((await keptRecords(browser.storage).load(HOME)).length).toBe(1);
  });

  it('is not offered twice after a reload that carried it', async () => {
    const page: Page = newPage(browser, 'one');
    await page.keeper.open(HOME);
    saveDraft('chat', 'typ');
    holdUnsent(message('u1', HOME.server));
    await page.keeper.changed();
    // The reload's own handoff put a newer state into memory before the record is read.
    saveDraft('chat', 'typed');
    const reloaded: Page = newPage(browser, 'one', true);
    await reloaded.keeper.open(HOME);
    releaseUnsent('u1');
    saveDraft('chat', '');
    await reloaded.keeper.changed();
    expect([...browser.disk.keys()]).toEqual(['kept-text:key']);
  });

  it('is kept nowhere where the browser cannot seal, which is said', async () => {
    browser.seals = false;
    const page: Page = newPage(browser, 'one');
    await page.keeper.open(HOME);
    saveDraft('chat', 'typed');
    await page.keeper.changed();
    expect([browser.disk.size, page.told.kept, page.told.cannot]).toEqual([0, false, 1]);
  });
});
