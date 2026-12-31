/** Where what is typed in apps' fields and not saved is kept on this device, for the account of this tab. */
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { browserSealedSecrets } from '@/lib/sealed-secret';
import { dbKeysWithPrefix } from '@/lib/storage-utils';
import { forgetTextDraftsOf, textDrafts, type TextDrafts } from './text-drafts';

/** Null when nobody is signed in here: there is no one to keep it for. */
export async function pageTextDrafts(appId: string): Promise<TextDrafts | null> {
  const account: bigint | null = await getCurrentCid();
  return account === null ? null : textDrafts(browserSealedSecrets, account, appId);
}

/** The account signed out of this browser. */
export const forgetAppTextOf = (account: bigint): Promise<void> => forgetTextDraftsOf({ ...browserSealedSecrets, keys: (prefix: string): Promise<string[]> => dbKeysWithPrefix('keyValue', prefix) }, account);
