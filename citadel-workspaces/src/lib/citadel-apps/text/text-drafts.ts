/**
 * What is typed in an app's field and not saved yet, kept on this device so a page that ends loses
 * none of it: one sealed record (lib/sealed-secret.ts) per text, under the account, the app and the
 * app's name for the text, all three bound into the seal. A record is let go when the text it holds
 * is saved, and every one of an account's when it signs out.
 */
import { decode as cborDecode, encode as cborEncode } from 'cbor-x';
import { openSecret, sealSecret, type SealedSecretStorage, type SealedSlot } from '@/lib/sealed-secret';
import type { TextDraft } from '../sdk/generated/TextDraft';

/** `by` is the field that wrote it: one field's save never lets go of what another still holds. */
export interface KeptDraft extends TextDraft { readonly by: string }

export interface TextDrafts {
  readonly read: (name: string) => Promise<TextDraft | null>;
  readonly keep: (name: string, draft: KeptDraft) => Promise<void>;
  /** Lets go of what `by` kept under `name`. */
  readonly forget: (name: string, by: string) => Promise<void>;
}

/** Where the records are; `keys` lists the ids that start with a prefix. */
export type DraftStorage = SealedSecretStorage & { readonly keys: (prefix: string) => Promise<readonly string[]> };

const prefixOf = (account: bigint): string => `app-text:of:${account.toString()}:`;
const slotOf = (account: bigint, appId: string, name: string): SealedSlot => {
  const id: string = `${prefixOf(account)}${appId}:${name}`;
  return { keyId: 'app-text:key', id, purpose: `citadel-${id}` };
};

async function kept(storage: SealedSecretStorage, slot: SealedSlot): Promise<KeptDraft | null> {
  const bytes: Uint8Array | null = await openSecret(storage, slot);
  if (bytes === null) return null;
  const v: Partial<KeptDraft> = Object(cborDecode(bytes)) as Partial<KeptDraft>;
  return typeof v.base === 'string' && typeof v.text === 'string' && typeof v.by === 'string' ? { base: v.base, text: v.text, by: v.by } : null;
}

/** The drafts of one app for one account. Writes to one text go one after another, in the order asked. */
export function textDrafts(storage: SealedSecretStorage, account: bigint, appId: string): TextDrafts {
  let last: Promise<void> = Promise.resolve();
  const inTurn = (write: () => Promise<void>): Promise<void> => {
    const mine: Promise<void> = last.then(write);
    last = mine.catch((): void => undefined);
    return mine;
  };
  return {
    read: async (name: string): Promise<TextDraft | null> => {
      const found: KeptDraft | null = await kept(storage, slotOf(account, appId, name));
      return found === null ? null : { base: found.base, text: found.text };
    },
    keep: (name: string, draft: KeptDraft): Promise<void> => inTurn((): Promise<void> => sealSecret(storage, slotOf(account, appId, name), cborEncode(draft))),
    forget: (name: string, by: string): Promise<void> => inTurn(async (): Promise<void> => {
      const slot: SealedSlot = slotOf(account, appId, name);
      if ((await kept(storage, slot))?.by === by) await storage.delete(slot.id);
    }),
  };
}

/** The same drafts under names of `scope`'s own. */
export function scopedDrafts(drafts: TextDrafts, scope: string): TextDrafts & { /** From here on every one of them is the text `as`, which is not the scope's. */ readonly become: (as: string) => void } {
  let became: string | null = null;
  const at = (name: string): string => became ?? `${scope}:${name}`;
  return {
    read: (name: string): Promise<TextDraft | null> => drafts.read(at(name)),
    keep: (name: string, draft: KeptDraft): Promise<void> => drafts.keep(at(name), draft),
    forget: (name: string, by: string): Promise<void> => drafts.forget(at(name), by),
    become: (as: string): void => { became = as; },
  };
}

/** Lets go of everything kept under names of `scope`. */
export async function dropDraftsOf(storage: DraftStorage, account: bigint, appId: string, scope: string): Promise<void> {
  await Promise.all((await storage.keys(`${prefixOf(account)}${appId}:${scope}:`)).map((id: string): Promise<void> => storage.delete(id)));
}

/** The account signed out: nothing it typed into an app's field stays on this device. */
export async function forgetTextDraftsOf(storage: DraftStorage, account: bigint): Promise<void> {
  await Promise.all((await storage.keys(prefixOf(account))).map((id: string): Promise<void> => storage.delete(id)));
}
