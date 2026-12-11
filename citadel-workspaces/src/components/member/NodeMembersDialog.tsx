/**
 * Everyone at one level of the tree, in a dialog: the sidebar's "View all" and the node top bar's
 * member group open this same one.
 *
 * Self-contained: it holds the edit, remove and permissions modals its rows open, so a caller only
 * says whether it is open. It does not wait for the sidebar to hear an event -- on a phone the sidebar
 * is a sheet that may not be mounted. The people are the caller's: the sidebar hands over the rows it
 * already draws, the top bar its roster, which becomes rows through the same planner (use-member-rows),
 * so both show the same people in the same order with the same unread counts and presence. The title
 * is the one heading, Members (members-section-label).
 */
import { useRef, useState, type MutableRefObject } from 'react';
import { Users } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { rosterSummary } from '@/components/chat/pane/NodeChatHeader';
import { rosterEntries } from '@/lib/chat/transport/node-signals';
import { ScrollArea } from '@/components/ui/scroll-area';
import { MemberManagementModal } from '@/components/member/MemberManagementModal';
import { MemberPermissionsDialog } from '@/components/permissions/MemberPermissionsDialog';
import { AllMembersRow } from '@/components/layout/sidebar/AllMembersRow';
import { useMemberActionBlocks } from '@/components/layout/sidebar/use-member-action-blocks';
import type { MemberActionBlocks } from '@/components/layout/sidebar/member-actions-gate';
import { useMemberChatOpener, type MemberChatOpener } from '@/components/layout/sidebar/use-member-chat-opener';
import { useMemberFilesOpener, type MemberFilesOpener } from '@/components/layout/sidebar/use-member-files-opener';
import { useMemberRows, type MemberRows } from '@/components/layout/sidebar/use-member-rows';
import type { MemberRow } from '@/components/layout/sidebar/use-member-dedupe';
import { useLevelName } from '@/hooks/use-level-name';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { useAdminStanding } from '@/components/layout/sidebar/use-admin-standing';
import { requestSettings } from '@/lib/settings-request';

type MemberAction = 'edit' | 'remove' | 'permissions';

/** Rows already planned, or only a roster to plan them from. */
type DialogPeople = MemberRows | { readonly members: readonly WorkspaceMember[] };

interface NodeMembersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The level on screen; null is the workspace itself. */
  nodeId: string | null;
  people: DialogPeople;
  title: string;
}

interface RowListProps {
  nodeId: string | null;
  people: MemberRows;
  onClose: () => void;
  onAction: (member: WorkspaceMember, action: MemberAction) => void;
}

/** Mounted only while the dialog is open, so the contacts it asks for are not fetched for a closed one. */
function RosterRowList({ members, ...list }: Omit<RowListProps, 'people'> & { members: readonly WorkspaceMember[] }): JSX.Element {
  const { state } = useWorkspace();
  return <RowList {...list} people={useMemberRows(members, state.currentUser?.username)} />;
}

function RowList({ nodeId, people, onClose, onAction }: RowListProps): JSX.Element {
  const { state } = useWorkspace();
  const currentUsername: string | undefined = state.currentUser?.username;
  const blocks: MemberActionBlocks = useMemberActionBlocks(nodeId ?? WORKSPACE_ROOT_ID);
  const nameOfLevel: (levelId: string) => string = useLevelName();
  const openChatWith: MemberChatOpener = useMemberChatOpener(currentUsername, people.contacts);
  const openFilesOf: MemberFilesOpener = useMemberFilesOpener(currentUsername, people.contacts);
  // Opening a chat leaves the dialog: the chat is what the click was for.
  const withClose = (open: (() => void) | null): (() => void) | null =>
    open === null ? null : (): void => { onClose(); open(); };
  return (
    <div className="space-y-2">
      {people.rows.map((row: MemberRow) => (
        <AllMembersRow
          key={row.member.id}
          row={row}
          currentUsername={currentUsername}
          blocks={blocks}
          nameOfLevel={nameOfLevel}
          onManagePermissions={() => onAction(row.member, 'permissions')}
          onEditMember={() => onAction(row.member, 'edit')}
          onRemoveMember={() => onAction(row.member, 'remove')}
          onOpenChat={withClose(openChatWith(row.member))}
          onOpenFiles={withClose(openFilesOf(row.member))}
        />
      ))}
    </div>
  );
}

/** Under the one title: whose members these are, and the count the chat's header used to carry. */
function Whose({ nodeId, people }: { nodeId: string | null; people: DialogPeople }): JSX.Element {
  const { state } = useWorkspace();
  const name: string = (nodeId === null ? undefined : state.nodes[nodeId]?.name) ?? state.workspace?.name ?? '';
  const members: readonly WorkspaceMember[] = 'rows' in people ? people.rows.map((row: MemberRow): WorkspaceMember => row.member) : people.members;
  const count: string = rosterSummary(rosterEntries(members) ?? []);
  return <DialogDescription data-testid="node-members-whose">{name === '' ? count : `${name}: ${count}`}</DialogDescription>;
}

/**
 * For whoever administers the workspace: the way from this level's list to everyone and their roles
 * (Settings, Members and roles). Mounted only while the dialog is open, like the rows.
 */
function SeeEveryone({ onLeave }: { onLeave: () => void }): JSX.Element | null {
  if (!useAdminStanding().isAdmin) return null;
  return (
    <button
      type="button"
      onClick={(): void => { onLeave(); requestSettings('members'); }}
      data-testid="see-everyone-and-roles"
      className="inline-flex min-h-[44px] items-center gap-2 self-start rounded-md px-2 text-sm font-medium text-primary-accent hover:bg-primary-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Users className="h-4 w-4" aria-hidden="true" />See everyone and their roles
    </button>
  );
}

export function NodeMembersDialog({ open, onOpenChange, nodeId, people, title }: NodeMembersDialogProps): JSX.Element {
  const [acting, setActing] = useState<{ member: WorkspaceMember; action: MemberAction } | null>(null);
  // Radix returns focus only to a DialogTrigger, and both openers are plain buttons, so closing left
  // focus on nothing. The element focused when it opened gets it back.
  const opener: MutableRefObject<HTMLElement | null> = useRef<HTMLElement | null>(null);
  const rememberOpener = (): void => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; };
  const returnFocus = (event: Event): void => { event.preventDefault(); opener.current?.focus(); };
  const domainId: string | undefined = nodeId ?? undefined;
  const done = (): void => setActing(null);
  // The dialog closes and the chosen modal opens in its place.
  const act = (member: WorkspaceMember, action: MemberAction): void => { onOpenChange(false); setActing({ member, action }); };
  const target: { id: string; username: string; roleId: string | undefined } | undefined = acting === null ? undefined : { id: acting.member.id, username: acting.member.username, roleId: acting.member.roleId };
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl border-border" data-testid="node-members-dialog" onOpenAutoFocus={rememberOpener} onCloseAutoFocus={returnFocus}>
          <DialogHeader><DialogTitle className="text-foreground">{title}</DialogTitle><Whose nodeId={nodeId} people={people} /></DialogHeader>
          <ScrollArea className="max-h-[60vh]">
            {'rows' in people
              ? <RowList nodeId={nodeId} people={people} onClose={() => onOpenChange(false)} onAction={act} />
              : <RosterRowList nodeId={nodeId} members={people.members} onClose={() => onOpenChange(false)} onAction={act} />}
          </ScrollArea>
          {open && <SeeEveryone onLeave={() => onOpenChange(false)} />}
        </DialogContent>
      </Dialog>
      <MemberManagementModal isOpen={acting?.action === 'edit'} onClose={done} mode="edit" domainId={domainId} member={acting?.action === 'edit' ? target : undefined} />
      <MemberManagementModal isOpen={acting?.action === 'remove'} onClose={done} mode="remove" domainId={domainId} member={acting?.action === 'remove' ? target : undefined} />
      {acting?.action === 'permissions' && (
        <MemberPermissionsDialog open onClose={done} member={acting.member} domainId={nodeId ?? WORKSPACE_ROOT_ID} />
      )}
    </>
  );
}
