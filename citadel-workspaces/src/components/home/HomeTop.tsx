/**
 * What stands above the workspace's page on Home: the catch-up strip (what is unread, what is on
 * today), and, while a new workspace still has setup left that this person can do and they have
 * not hidden it, its setup list.
 * Both are built from what the app holds; with nothing to show, nothing is drawn and the page
 * starts at the top as it always did.
 */
import '@/styles/page-text.css';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermission } from '@/hooks/use-permission';
import { confirms } from '@/hooks/use-permission-result';
import type { DomainMembers } from '@/hooks/use-domain-members';
import { topLevelTrees } from '@/components/layout/sidebar/tree-node-utils';
import { topLevelChildTypes } from '@/components/layout/sidebar/child-type-choice';
import { singularLevelLabel } from '@/components/layout/sidebar/FocusedTree/level-labels';
import { midSentence } from '@/lib/level-text';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { catchUpItems, type CatchUpItem, type TodayEvent } from '@/lib/home/catch-up';
import { requestSetup } from '@/lib/home/setup-requests';
import { setupSteps, type SetupStep, type SetupStepId } from '@/lib/home/setup-steps';
import { CatchUpStrip } from './CatchUpStrip';
import { SetupList } from './SetupList';
import type { TodayEventsProps } from './TodayEvents';
import { useCatchUpOpener, useUnread, type Unread } from './use-catch-up';
import type { SetupHidden } from './use-setup-hidden';

/** What the page under Home says about itself (BaseOffice). */
export interface HomePage {
  /** Whether this person may edit the workspace's page, and it is stored somewhere to be saved to. */
  readonly canEdit: boolean;
  /** Whether the page has stored words of its own. */
  readonly written: boolean;
  readonly startEditing: () => void;
  readonly roster: DomainMembers;
}

interface HomeTopProps {
  readonly page: HomePage;
  /** Mounts what reads today's events and reports them; the app's is TodayEventsLoader. */
  readonly today: (props: TodayEventsProps) => ReactNode;
  /** This account's choice to hide the setup list; the app's is kept in the browser (HomeAbove). */
  readonly setup: SetupHidden;
}

const NO_STEPS: SetupStep[] = [];

function useSetup(page: HomePage): SetupStep[] {
  const { state } = useWorkspace();
  const createSpace: boolean = confirms(usePermission(WORKSPACE_ROOT_ID, 'EditTreeStructure')) && Boolean(state.treeSchema);
  const invite: boolean = confirms(usePermission(WORKSPACE_ROOT_ID, 'AddUsers'));
  const { roster } = page;
  const spaces: number = useMemo((): number => topLevelTrees(Object.values(state.nodes)).length, [state.nodes]);
  // Until the tree and the roster have answered, any step drawn would be a guess.
  if (state.loading.nodes || roster.isLoadingMembers || !state.workspace?.name) return [];
  return setupSteps({
    workspaceName: state.workspace.name, spaces, members: roster.members.length, homeWritten: page.written,
    rosterKnown: !roster.membersUnavailable && !roster.membersHidden,
    levelName: midSentence(singularLevelLabel(topLevelChildTypes(state.treeSchema))),
    can: { createSpace, invite: invite && !roster.membersUnavailable && !roster.membersHidden, writeHome: page.canEdit },
  });
}

export function HomeTop({ page, today, setup }: HomeTopProps): JSX.Element | null {
  const { state } = useWorkspace();
  const me: string | null = state.currentUser?.username ?? null;
  const [events, setEvents] = useState<readonly TodayEvent[]>([]);
  const onEvents: (next: readonly TodayEvent[]) => void = useCallback((next: readonly TodayEvent[]): void => setEvents(next), []);
  const unread: Unread = useUnread();
  const items: CatchUpItem[] = useMemo((): CatchUpItem[] => catchUpItems({ chats: unread.chats, groups: unread.groups, events }), [unread.chats, unread.groups, events]);
  const open: ReturnType<typeof useCatchUpOpener> = useCatchUpOpener();
  const listed: SetupStep[] = useSetup(page);
  // Hidden for good, or not yet known: no list. Only a read "not hidden" draws it.
  const steps: SetupStep[] = setup.hidden === false ? listed : NO_STEPS;
  const onStep = (id: SetupStepId): void => {
    if (id === 'home') page.startEditing();
    else if (id === 'space' || id === 'invite') requestSetup(id);
  };
  return (
    <>
      {me !== null && today({ me, onEvents })}
      {(items.length > 0 || steps.length > 0) && (
        <div className="page-column flex flex-col gap-[12px] pt-[24px]" data-testid="home-top">
          <CatchUpStrip items={items} onOpen={open} />
          <SetupList workspaceName={state.workspace?.name ?? ''} steps={steps} onStep={onStep} onHide={setup.hide} />
        </div>
      )}
    </>
  );
}
