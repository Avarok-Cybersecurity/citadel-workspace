/** The chats' own memory of what is typed and not sent, as the text keeper reads it and puts it back. */
import { sameAddress } from '@/lib/sessions/same-server';
import { dropDraftsOf, exportDrafts, importDrafts } from '../draft-store';
import { allEdits, dropEditsOf, editsFromText, type UnfinishedEdit } from '../unfinished-edits';
import { unsentFromText, unsentToText } from '../unsent-handoff';
import { dropUnsentOf, restoreUnsent, unsentMessage, unsentMessages, type UnsentMessage } from '../unsent-messages';
import type { TextAccount, TextItem } from './kept-record';
import type { TextMemory } from './text-keeper';

const ofCid = (key: string, cid: bigint): boolean => key.startsWith(`${cid.toString()}:`);
const isOf = (m: UnsentMessage, { cid, server }: TextAccount): boolean =>
  m.place !== null && m.place.cid === cid && (m.place.server === '' || sameAddress(m.place.server, server));

const drafts = ({ cid }: TextAccount): TextItem[] => exportDrafts().filter(([key]: [string, string]): boolean => ofCid(key, cid))
  .map(([key, text]: [string, string]): TextItem => ({ kind: 'draft', key, text }));
const edits = ({ cid }: TextAccount): TextItem[] => allEdits().filter(([key]: readonly [string, UnfinishedEdit]): boolean => ofCid(key, cid))
  .map(([key, edit]: readonly [string, UnfinishedEdit]): TextItem => ({ kind: 'edit', key, text: JSON.stringify([[key, edit]]) }));
const messages = (account: TextAccount): TextItem[] => unsentMessages.get().filter((m: UnsentMessage): boolean => isOf(m, account))
  .map((m: UnsentMessage): TextItem => ({ kind: 'message', key: m.id, text: unsentToText([m]) }));

function putBackMessage(account: TextAccount, { key, text }: TextItem): boolean {
  // Held already is the same message, come back another way.
  if (unsentMessage(key) === null) restoreUnsent(unsentFromText(text).filter((m: UnsentMessage): boolean => isOf(m, account)));
  return true;
}

export const chatMemory: TextMemory = {
  of: (account: TextAccount): readonly TextItem[] => [...drafts(account), ...edits(account), ...messages(account)],
  putBack: (account: TextAccount, item: TextItem): boolean => {
    if (item.kind === 'message') return putBackMessage(account, item);
    if (!ofCid(item.key, account.cid)) return true;
    // One box a chat: a draft and an edit never wait in it together.
    const there: TextItem | undefined = [...drafts(account), ...edits(account)].find((i: TextItem): boolean => i.key === item.key);
    if (there !== undefined) return there.kind === item.kind && there.text === item.text;
    if (item.kind === 'draft') importDrafts([[item.key, item.text]]);
    else editsFromText(item.text);
    return true;
  },
  drop: (cid: bigint): void => { dropDraftsOf(cid); dropEditsOf(cid); dropUnsentOf(cid); },
  hasOther: (accounts: readonly TextAccount[]): boolean =>
    unsentMessages.get().some((m: UnsentMessage): boolean => !accounts.some((a: TextAccount): boolean => isOf(m, a)))
    || [...exportDrafts(), ...allEdits()].some(([key]: readonly [string, unknown]): boolean => !accounts.some((a: TextAccount): boolean => ofCid(key, a.cid))),
};
