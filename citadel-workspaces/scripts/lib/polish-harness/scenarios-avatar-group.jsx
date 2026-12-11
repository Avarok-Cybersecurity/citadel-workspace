/**
 * The node top bar with its member group, and every avatar colour: input for the real OfficeLayout and
 * MemberAvatar, so checks-avatar-group.mjs can measure the bar at every width and the initials in both
 * themes. The roster is what useDomainMembers would hand BaseOffice.
 */
import { useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { OfficeHeaderSlotContext } from '@/components/office/office-header-slot';
import { AvatarGroup } from '@/components/shared/avatar-group/AvatarGroup';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { AVATAR_SWATCHES, personAvatarSwatch } from '@/lib/avatar-color';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { Shell, DEEP, treeNode } from './scenarios-screens.jsx';
import carlitoBold from '../../../public/fonts/cdoc/Carlito-Bold.ttf?url';

const NOTHING = () => {};
const NAMES = ['Alice Kim', 'Marc Brown', 'John Doe', 'Thomas Braun', 'Priya Nair', 'Kenji Sato', 'Lena Fischer', 'Omar Haddad', 'Sofia Rossi', 'Ade Okafor'];

/** @returns {import('@/types/workspace-entities').WorkspaceMember[]} */
const people = (count) => Array.from({ length: count }, (_, i) => {
  const name = `${NAMES[i % NAMES.length]}${i < NAMES.length ? '' : ` ${Math.floor(i / NAMES.length) + 1}`}`;
  const username = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return { id: username, username, displayName: name, isOnline: i % 3 === 0, banned: false, createdAt: 0, updatedAt: 0 };
});

/** @returns {import('@/hooks/use-domain-members').DomainMembers} */
const roster = (count) => ({ members: people(count), isLoadingMembers: false, membersUnavailable: false, membersHidden: false });

const SHALLOW = (name) => ({
  ...DEEP,
  nodes: { tech: treeNode('tech', WORKSPACE_ROOT_ID, 'Office', name) },
});

function Bar({ state, nodeId, title, count, extra }) {
  return (
    <Shell route={`/workspace?nodeId=${nodeId}`} state={state}>
      {/* Placed as AppLayout's <main> places it: the rest of the row, never wider. */}
      <main className="flex-1 overflow-x-hidden">
        <OfficeLayout title={title} nodeId={nodeId} roster={roster(count)} isEditing={false} onEditToggle={NOTHING} canEdit>
          <p style={{ padding: 16 }}>The page under the header.</p>
          {extra}
        </OfficeLayout>
      </main>
    </Shell>
  );
}

/** A room's tabs, moved up into the bar as NodeTabs does while a document sits beside its chat. */
function SlotTabs() {
  const slot = useContext(OfficeHeaderSlotContext);
  if (slot === null) return null;
  return createPortal(
    // Shaped as TabRow's in-header row: it fills the slot and its tabs scroll, never clip.
    <div className="flex min-w-0 flex-1 items-stretch" data-testid="slot-tabs">
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overflow-y-hidden">
        {['Page', 'Chat', 'Calendar', 'Files', 'Whiteboard'].map((t) => <span key={t} className="shrink-0 px-3 py-2 text-sm">{t}</span>)}
      </div>
    </div>,
    slot,
  );
}

const LONG = 'Platform Reliability and Infrastructure Engineering Working Group';

/** One avatar per palette colour, each drawn with its initials (no picture), on the card. */
function Palette() {
  const usernames = [];
  for (let i = 0; usernames.length < AVATAR_SWATCHES.length && i < 1000; i += 1) {
    const id = `person-${i}`;
    if (!usernames.some((u) => personAvatarSwatch(u).fill === personAvatarSwatch(id).fill)) usernames.push(id);
  }
  return (
    <Shell>
      <div className="flex flex-wrap gap-3 bg-card p-4" data-testid="avatar-palette" data-swatches={AVATAR_SWATCHES.length}>
        {usernames.map((u, i) => <MemberAvatar key={u} username={u} name={NAMES[i % NAMES.length]} className="h-[28px] w-[28px] text-[12px]" />)}
      </div>
    </Shell>
  );
}

/** The widest initials there are, uncovered and covered, two letters and one,
 * an accent above and a tail below, with no picture to hide them. */
const LABELLED = [['Alice Kim', 'Mia Wong', 'Will Moss', 'Wes Winter', 'Marc Brown'], ['Wes Winter', 'Winter', 'Maya', 'Émile Åberg', 'Quinn Jones']]
  .map((names) => names.map((name) => ({ username: name.toLowerCase().replace(' ', '-'), name, online: false })));

/** @type {import('@/components/shared/avatar-group/avatar-group-layout').AvatarGroupSize[]} */
const SIZES_IN_USE = [20, 28, 32];

/**
 * Every size the app draws a group at, with one, two and three digits of "+N", and nobody left over.
 * `fontFamily` stands in for the font a system falls back to: the app's own is on Apple systems only.
 */
function Labels({ fontFamily }) {
  return (
    <Shell>
      <div className="flex flex-col gap-3 bg-card p-4" style={{ fontFamily }} data-testid="avatar-labels">
        {SIZES_IN_USE.flatMap((size) => [[0, 5], [1, 5], [0, 12], [0, 40], [0, 124]].map(([set, total]) => (
          <div key={`${size}-${set}-${total}`} data-case={`${size}px of ${total}`}>
            <AvatarGroup people={LABELLED[set]} total={total} layout="stack" size={size} max={5} surface="card" presence={false} noun={{ one: 'member', many: 'members' }} availablePx={null} onOpen={null} />
          </div>
        )))}
      </div>
    </Shell>
  );
}

/**
 * The widest of the fonts systems fall back to: a bold "W" is 1.1em in Verdana and DejaVu Sans. A CI runner
 * may have neither, so the last is a font the app carries, drawn large enough that its "W" is as wide.
 */
const WIDE_STACK = 'Verdana, "DejaVu Sans", "Harness Wide"';
const WIDE_FACE = `@font-face { font-family: "Harness Wide"; src: url("${carlitoBold}"); font-weight: 600; size-adjust: 125%; }`;

/** Drawn once the font is there: a label is fitted to the font it is first drawn in. */
function WideLabels() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void document.fonts.load('600 12px "Harness Wide"').then((faces) => { if (faces.length === 0) throw new Error('the wide font did not load'); setReady(true); }); }, []);
  return (
    <>
      <style>{WIDE_FACE}</style>
      {ready && <Labels fontFamily={WIDE_STACK} />}
    </>
  );
}

export const AVATAR_GROUP_SCENARIOS = {
  /** Four levels deep, names as long as people give them: the trail folds and truncates beside 12 members. */
  'office-header': () => <Bar state={DEEP} nodeId="standup" title={DEEP.nodes.standup.name} count={12} extra={null} />,
  'office-header-short': () => <Bar state={SHALLOW('Technology')} nodeId="tech" title="Technology" count={12} extra={null} />,
  'office-header-long': () => <Bar state={SHALLOW(LONG)} nodeId="tech" title={LONG} count={40} extra={null} />,
  'office-header-slot': () => <Bar state={SHALLOW('Technology')} nodeId="tech" title="Technology" count={12} extra={<SlotTabs />} />,
  'avatar-palette': Palette,
  'avatar-labels': () => <Labels fontFamily={undefined} />,
  'avatar-labels-wide': WideLabels,
};
