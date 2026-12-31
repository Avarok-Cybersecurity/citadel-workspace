/** The page's part of a place's card: who is there and online, as the server lets this person know, and the app's own actions with their own checks. */
import { useSyncExternalStore } from 'react';
import { GroupCallControls } from '@/components/call/GroupCallControls';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { useShareLauncher, type ShareLauncher } from '@/components/share/use-share-launcher';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useDomainCallMembers } from '@/hooks/use-domain-call-members';
import { useDomainMembers, type DomainMembers } from '@/hooks/use-domain-members';
import { useMemberPresence, type MemberPresence } from '@/hooks/use-member-presence';
import { usePermission } from '@/hooks/use-permission';
import { permits } from '@/hooks/use-permission-result';
import { useSelectNode } from '@/hooks/use-select-node';
import { releasedAgent } from '@/lib/agent-update/released-agent';
import type { RoomCallRoster } from '@/lib/call/callable-members';
import { errorLog } from '@/lib/debug-config';
import { askNodeAction } from '@/lib/node-actions-request';
import { askForTab } from '@/lib/node-tabs/tab-memory';
import type { NodeTabKey } from '@/lib/node-tabs/tab-list';
import type { WorkspaceMember } from '@/types/workspace-entities';
import type { CardAsk } from './org-ports';

const SHOWN: number = 4;

export function OrgAbout({ nodeId, name, phone, onLeave }: CardAsk): JSX.Element {
  const { state } = useWorkspace();
  const node: DomainNode | undefined = state.nodes[nodeId];
  const { members, isLoadingMembers, membersUnavailable, membersHidden }: DomainMembers = useDomainMembers(nodeId);
  const online: MemberPresence = useMemberPresence();
  const known: boolean = !isLoadingMembers && !membersUnavailable && !membersHidden;
  const roster: RoomCallRoster = useDomainCallMembers(known ? members : null);
  const share: ShareLauncher = useShareLauncher();
  const select: ReturnType<typeof useSelectNode> = useSelectNode();
  const mayAdd: boolean = permits(usePermission(nodeId, 'CreateNode')) && !phone;
  const maySet: boolean = permits(usePermission(nodeId, 'UpdateNodeSettings')) && !phone;
  const chat: string | null = node?.chat_enabled === true ? node.chat_channel_id ?? null : null;
  const go = (tab: NodeTabKey): void => { askForTab(nodeId, tab); select(nodeId).catch((error: unknown): void => errorLog('Desktop', 'the place could not be opened from the organisation', error)); onLeave(); };
  const there: WorkspaceMember[] = members.filter((m: WorkspaceMember): boolean => online(m.username) === true);
  return (
    <>
      {known && members.length > 0 && <div className="org-people" data-testid="org-people">
        <p>{members.length === 1 ? '1 person' : `${members.length} people`}{there.length > 0 && `, ${there.length} online`}</p>
        <ul>{[...there, ...members.filter((m: WorkspaceMember): boolean => !there.includes(m))].slice(0, SHOWN).map((m: WorkspaceMember): JSX.Element => <li key={m.username}><span>{m.displayName}</span>{online(m.username) === true && <small>online</small>}</li>)}</ul>
        {members.length > SHOWN && <p>and {members.length - SHOWN} more</p>}
      </div>}
      <div className="org-acts">
        <button type="button" onClick={(): void => go('content')}>Open its page</button>
        {chat !== null && <button type="button" onClick={(): void => go('chat')}>Message</button>}
        {chat !== null && known && roster.callable.length > 0 && <GroupCallControls home={{ kind: 'node', roomId: chat, nodeId }} roomName={name} members={roster.callable} notConnected={roster.notConnected} />}
        <button type="button" onClick={(): void => share.open({ kind: 'node', nodeId, name })}>Share this place</button>
        {mayAdd && <button type="button" onClick={(): void => { askNodeAction({ action: 'create-inside', nodeId }); onLeave(); }}>New inside</button>}
        {maySet && <button type="button" onClick={(): void => { askNodeAction({ action: 'settings', nodeId }); onLeave(); }}>Who may do what</button>}
      </div>
      {share.dialog}
    </>
  );
}

/** The release this page was built with, as the site names it. */
export const useShippedVersion = (): string | null => useSyncExternalStore(releasedAgent.subscribe, releasedAgent.get);
