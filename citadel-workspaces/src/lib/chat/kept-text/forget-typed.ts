/** Everything an account typed and did not send or save: what its chats keep, and what its apps' fields do. Loaded when one signs out, not before. */
import { forgetAppTextOf } from '@/lib/citadel-apps/text/page-text-drafts';
import { forgetTextOf } from './kept-text-page';

export const forgetTypedBy = async (cid: bigint): Promise<void> => { await Promise.all([forgetTextOf(cid), forgetAppTextOf(cid)]); };
