/**
 * What is typed and not sent, as it is kept on this device for one account: sealed whole, one record
 * for the account at its workspace server. Both are bound into the seal, so a record opens only as
 * the account's it was written for.
 *
 * Several windows of the browser may write for one account. Each item names the window that has it
 * in memory (`owner`), and a window rewrites its own alone.
 */
import { decode as cborDecode, encode as cborEncode } from 'cbor-x';
import { canonicalAddress } from '@/lib/sessions/same-server';
import { openSecret, sealSecret, type SealedSecretStorage, type SealedSlot } from '@/lib/sealed-secret';

export interface TextAccount {
  readonly cid: bigint;
  /** Its workspace server. Two servers' accounts may share one number. */
  readonly server: string;
}

export interface TextItem {
  readonly kind: 'draft' | 'edit' | 'message';
  /** The chat (scopedDraftKey), or the message's id. */
  readonly key: string;
  readonly text: string;
}

export interface OwnedItem extends TextItem { readonly owner: string }

export interface KeptRecords {
  load(account: TextAccount): Promise<readonly OwnedItem[]>;
  /** With no item left, nothing is kept. */
  save(account: TextAccount, items: readonly OwnedItem[]): Promise<void>;
  /** The accounts under this number that have a record. */
  under(cid: bigint): Promise<readonly TextAccount[]>;
}

/** Where the records are; `keys` lists the ids that start with a prefix. */
export type KeptTextStorage = SealedSecretStorage & { keys(prefix: string): Promise<readonly string[]> };

const prefixOf = (cid: bigint): string => `kept-text:of:${cid.toString()}@`;

function slotOf({ cid, server }: TextAccount): SealedSlot {
  const at: string = canonicalAddress(server);
  return { keyId: 'kept-text:key', id: `${prefixOf(cid)}${at}`, purpose: `citadel-kept-text:${cid.toString()}@${at}` };
}

const KINDS: ReadonlySet<unknown> = new Set<TextItem['kind']>(['draft', 'edit', 'message']);

function isItem(value: unknown): value is OwnedItem {
  const v: Partial<OwnedItem> = Object(value) as Partial<OwnedItem>;
  return KINDS.has(v.kind) && typeof v.key === 'string' && typeof v.text === 'string' && typeof v.owner === 'string';
}

export function keptRecords(storage: KeptTextStorage): KeptRecords {
  return {
    load: async (account: TextAccount): Promise<readonly OwnedItem[]> => {
      const kept: Uint8Array | null = await openSecret(storage, slotOf(account));
      const items: unknown = kept === null ? [] : cborDecode(kept);
      return Array.isArray(items) ? items.filter(isItem) : [];
    },
    save: (account: TextAccount, items: readonly OwnedItem[]): Promise<void> =>
      items.length === 0 ? storage.delete(slotOf(account).id) : sealSecret(storage, slotOf(account), cborEncode(items)),
    under: async (cid: bigint): Promise<readonly TextAccount[]> =>
      (await storage.keys(prefixOf(cid))).map((id: string): TextAccount => ({ cid, server: id.slice(prefixOf(cid).length) })),
  };
}
