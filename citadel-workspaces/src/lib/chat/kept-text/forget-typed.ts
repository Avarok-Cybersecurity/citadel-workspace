/** Everything an account typed and did not send or save: what its chats keep, what its apps' fields do, and what its apps left suspended. Loaded when one signs out, not before. */
import { forgetAppTextOf } from '@/lib/citadel-apps/text/page-text-drafts';
import { forgetSuspended } from '@/lib/desktop/suspended/page-suspended';
import { forgetTextOf } from './kept-text-page';

export const forgetTypedBy = async (cid: bigint): Promise<void> => { await Promise.all([forgetTextOf(cid), forgetAppTextOf(cid), forgetSuspended(cid)]); };
