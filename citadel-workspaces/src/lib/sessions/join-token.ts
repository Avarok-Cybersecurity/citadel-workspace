/**
 * The browser's memory that it joined a session another window holds.
 *
 * A password `AttachSession` earns a token from the agent (agent 0.8.6,
 * kernel/attach_tokens.rs): presented later it attaches this browser again
 * without the password, for as long as the session lives. It is a credential,
 * so it is kept sealed (sealed-secret.ts), with the session's cid bound in so a
 * sealed token cannot be replayed as another session's.
 */
import { browserSealedSecrets, openSecret, sealSecret, type SealedSecretStorage, type SealedSlot } from '../sealed-secret';

export type JoinTokenStorage = SealedSecretStorage;

const slotOf = (cid: bigint): SealedSlot => ({
  keyId: 'multi-window:join-key',
  id: `multi-window:join-token:${cid.toString()}`,
  purpose: `citadel-join:${cid.toString()}`,
});

export async function rememberJoin(storage: JoinTokenStorage, cid: bigint, token: Uint8Array): Promise<void> {
  await sealSecret(storage, slotOf(cid), token);
}

/** The token this browser earned for `cid`, or null; one that will not open is forgotten. */
export async function recallJoin(storage: JoinTokenStorage, cid: bigint): Promise<Uint8Array | null> {
  return openSecret(storage, slotOf(cid));
}

export async function forgetJoin(storage: JoinTokenStorage, cid: bigint): Promise<void> {
  await storage.delete(slotOf(cid).id);
}

export const browserJoinTokens: JoinTokenStorage = browserSealedSecrets;

const inPage = (key: string): string => `in-page:${key}`;

/**
 * The tokens the agent in this browser gave. Kept apart: a page that ran the accounts itself while
 * the installed agent hung goes back to that agent with the token that one gave.
 */
export const inPageJoinTokens: JoinTokenStorage = {
  get: (key: string): Promise<unknown> => browserSealedSecrets.get(inPage(key)),
  put: (key: string, value: unknown): Promise<void> => browserSealedSecrets.put(inPage(key), value),
  delete: (key: string): Promise<void> => browserSealedSecrets.delete(inPage(key)),
};
