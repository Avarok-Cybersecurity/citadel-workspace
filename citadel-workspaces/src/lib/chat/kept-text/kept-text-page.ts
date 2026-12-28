/**
 * This page's text keeper (text-keeper.ts): its storage, locks and account. Loaded with the chats,
 * and by a sign-out (forget-text-on-sign-out.ts).
 */
import { toast } from 'sonner';
import { connectionManager } from '@/lib/connection';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { browserSealedSecrets } from '@/lib/sealed-secret';
import { sameAddress } from '@/lib/sessions/same-server';
import { dbKeysWithPrefix } from '@/lib/storage-utils';
import type { StoredSession } from '@/types/session-types';
import { browserSessionStorage } from '../draft-handoff';
import { onDraftsChanged, textReturned } from '../draft-store';
import { allTextKept } from '../text-kept';
import { onEditsChanged } from '../unfinished-edits';
import { unsentMessages } from '../unsent-messages';
import { chatMemory } from './chat-memory';
import { keptRecords, type KeptRecords, type TextAccount } from './kept-record';
import { sayOnceThatNothingIsKept } from './said-once';
import { textKeeper, type TextKeeper } from './text-keeper';
import { textWindows } from './text-windows';

const records: KeptRecords = keptRecords({ ...browserSealedSecrets, keys: (prefix: string): Promise<string[]> => dbKeysWithPrefix('keyValue', prefix) });

const keeper: TextKeeper = textKeeper({
  records,
  windows: textWindows(navigator.locks as LockManager | undefined, browserSessionStorage()),
  memory: chatMemory,
  onReturned: (): void => textReturned.set(textReturned.get() + 1),
  onKept: allTextKept.set,
  onCannot: (error: unknown): void => {
    console.error('What is typed and not sent could not be kept on this device:', error);
    sayOnceThatNothingIsKept((text: string): void => { toast.warning(text, { duration: Infinity, closeButton: true }); });
  },
});

let opened: TextAccount | null = null;
/** The workspace server of each account this window had: a sign-out may name an account no list has any more. */
const serverOf: Map<bigint, string> = new Map<bigint, string>();

/** The account in this window is one whose text is kept, once its workspace server is known. */
export async function keepTextOfThisAccount(): Promise<void> {
  const cid: bigint | null = instanceManager.cid;
  const session: StoredSession | null = cid === null ? null : await connectionManager.getTabSelectedSession();
  if (session === null || session.cid !== cid || instanceManager.cid !== cid || session.serverAddress.trim() === '') return;
  if (opened?.cid === cid && sameAddress(opened.server, session.serverAddress)) return;
  opened = { cid, server: session.serverAddress };
  serverOf.set(cid, session.serverAddress);
  await keeper.open(opened);
}

const reported = (error: unknown): void => console.error('The account whose text is kept could not be read:', error);
const open = (): void => { keepTextOfThisAccount().catch(reported); };
const changed = (): void => { open(); void keeper.changed(); };

onDraftsChanged(changed);
onEditsChanged(changed);
unsentMessages.subscribe(changed);
eventEmitter.on('instance:cid-changed', (): void => { opened = null; open(); });
open();

const GONE: BroadcastChannel | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('citadel:kept-text-gone');

function forgetHere(account: TextAccount): Promise<void> {
  if (opened?.cid === account.cid) opened = null;
  return keeper.forget(account);
}
GONE?.addEventListener('message', ({ data }: MessageEvent<TextAccount>): void => { void forgetHere(data); });

/** The account `cid` was signed out or removed: nothing it typed stays on this device, in any window. */
export async function forgetTextOf(cid: bigint): Promise<void> {
  const kept: readonly TextAccount[] = await records.under(cid);
  const known: StoredSession | undefined = connectionManager.getStoredSessionsArray().find((s: StoredSession): boolean => s.cid === cid);
  const server: string | undefined = serverOf.get(cid) ?? known?.serverAddress ?? (kept.length === 1 ? kept[0].server : undefined);
  if (server === undefined) {
    if (kept.length > 0) console.warn(`Which of ${kept.length} accounts under the number ${cid} was signed out is not known; what they typed stays sealed.`);
    return;
  }
  const account: TextAccount = { cid, server };
  GONE?.postMessage(account);
  await forgetHere(account);
}
