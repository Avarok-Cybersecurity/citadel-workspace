/**
 * The removed-contacts dialog, drawn by its shipped view over fixed rows: one contact, and many with
 * CI-style unbreakable names and every reason. "Show" opens it, so focus has somewhere to return to.
 */
import { useState } from 'react';
import { RemovedContactsView } from '@/components/contacts/RemovedContactsDialog';

/** @typedef {import('@/lib/contacts-removed/read').RemovedContactNotice} Notice */
/** @type {Notice['reason'][]} */
const REASONS = ['Peer', 'ThisAccount', 'Unknown'];
/** @type {Notice[]} */
const ONE = [{ peerCid: 2n, peerUsername: 'ada', reason: 'Peer' }];
/** @type {Notice[]} */
const MANY = Array.from({ length: 12 }, (_, i) => ({
  peerCid: BigInt(100 + i),
  peerUsername: i % 4 === 3 ? null : `file_alice_${1794760367429 + i}_contractor_account`,
  reason: REASONS[i % 3],
}));

/** @param {{ rows: Notice[] }} props */
function Removed({ rows }) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(() => new Set());
  return (
    <main className="p-4">
      <button type="button" data-testid="removed-contacts-opener" className="h-[44px] rounded border px-4" onClick={() => setOpen(true)}>Show</button>
      <RemovedContactsView
        removed={open ? rows : []}
        asked={asked}
        askAgain={(cid) => setAsked((before) => new Set([...before, cid]))}
        close={() => { setOpen(false); setAsked(new Set()); }}
      />
    </main>
  );
}

export const REMOVED_CONTACTS_SCENARIOS = {
  'removed-contacts-one': () => <Removed rows={ONE} />,
  'removed-contacts-many': () => <Removed rows={MANY} />,
};
