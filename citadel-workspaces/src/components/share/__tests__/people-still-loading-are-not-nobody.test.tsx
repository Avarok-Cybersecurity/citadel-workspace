/** Live audit 2026-12-26: "No one else to add" was said of a member list that had not arrived. */
import { expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GrantBuilder, type RosterState } from '../GrantBuilder';
import type { GrantDraft } from '@/lib/share/grant-draft';
import type { ShareTarget } from '@/lib/share/share-target';

const TARGET: ShareTarget = { subject: { kind: 'place' }, path: '/office', label: 'Engineering', nodeId: null, group: null } as unknown as ShareTarget;
const EMPTY: GrantDraft = { members: [], roles: [], nodeViewers: null, workspace: false, group: null, booking: null };

it.each<[RosterState, string]>([
  ['loading', 'Loading people…'],
  ['failed', 'People did not load'],
  ['loaded', 'No one else to add'],
])('an empty list that is %s reads "%s"', (rosterState: RosterState, said: string) => {
  render(<GrantBuilder draft={EMPTY} onChange={() => {}} members={[]} rosterState={rosterState} roles={[]} target={TARGET} disabled={false} />);
  expect(screen.getByTestId('share-add-member').textContent).toBe(said);
});
