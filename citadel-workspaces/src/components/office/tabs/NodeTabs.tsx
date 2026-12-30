import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DocumentBesideContext } from '@/components/chat/pane/document-beside';
import { OfficeBarContext, OfficeHeaderSlotContext, type OfficeBar, type OfficeHeaderSlot } from '../office-header-slot';
import type { MoreAction } from '../OfficeMoreMenu';
import { EditPageButton } from '../EditPageButton';
import { tabsFitBar } from '../top-bar-room';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { NodeChat } from '../NodeChat';
import { chatSelf } from '@/lib/tab-identity';
import type { ChatSelf } from '@/lib/chat/transport/chat-transport';
import { GroupCallControls } from '@/components/call/GroupCallControls';
import type { RoomCallRoster } from '@/lib/call/callable-members';
import { usePermission } from '@/hooks/use-permission';
import { confirms, permits } from '@/hooks/use-permission-result';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { debugLog } from '@/lib/debug-config';
import type { GroupRestriction } from '@/components/chat/group-restriction';
import { GroupCallDock } from '@/components/call/GroupCallDock';
import { RoomCallStrip } from '@/components/call/RoomCallStrip';
import { useDomainCallMembers } from '@/hooks/use-domain-call-members';
import { useNodeRoster } from '@/hooks/use-node-roster';
import { useIsMobile } from '@/hooks/use-mobile';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { appIdsOf, type NodeTab, type NodeTabKey } from '@/lib/node-tabs/tab-list';
import type { NodeTabsModel } from './use-node-tabs';
import { useAppTabNames, type AppTabName } from './use-app-tab-names';
import { TabRow } from './TabRow';
import { TabMenu, tabMoreActions } from './TabMenu';
import { TabNotices } from './TabNotices';
import { useTabActions } from './use-tab-actions';
import { panelOverflowClass } from './panel-overflow';

interface NodeTabsProps {
  model: NodeTabsModel;
  contentView: ReactNode;
  /** The node's chat channel, which also scopes its group call; null when chat is off. */
  chatChannelId: string | null;
  /** The workspace node whose member roster a call here would ring. */
  nodeId: string;
  roomName: string;
  /** The reader's workspace id: what the server writes as the sender of their messages. */
  currentUserId: string;
  currentUserName: string;
  /** The reader's CID; undefined until the tab knows it. */
  currentUserCid: bigint | undefined;
  /** The channel's rules; null when it has none. */
  rules: string | null;
  /** What an app tab's panel shows (app-zone/AppTabPane.tsx). */
  appPanel: (appId: string, name: AppTabName) => ReactNode;
  /** Opens the marketplace to add a tab; null when this person may not add one. */
  onAdd: (() => void) | null;
}

/** The tab row where it stands: its own row, or (portalled, keeping the Tabs context) the office header's. */
function placed(slot: HTMLElement | null, row: JSX.Element): ReactNode {
  return slot === null ? row : createPortal(row, slot);
}

/**
 * A node's pane as tabs: its page, its chat when chat is on, and its app tabs, plus the calling
 * surface. The call docks ABOVE the tabs: inactive tab panels unmount, and a call that goes silent
 * whenever the user glances at another tab reads as dropped.
 *
 * While a chat here shows a document beside its conversation, the tab row moves up into the office
 * header's row (office-header-slot.ts), as a direct chat's tabs move into the document's title bar:
 * two rows of chrome stand over the document's ribbon, not four. Only where that row has room for
 * them beside the node's name; elsewhere they keep their own row.
 */
export function NodeTabs({
  model,
  contentView,
  chatChannelId,
  nodeId,
  roomName,
  currentUserId,
  currentUserName,
  currentUserCid,
  rules,
  appPanel,
  onAdd,
}: NodeTabsProps): JSX.Element {
  // Keyed by its parts: a new object every render would rebuild the chat's transport.
  const self: ChatSelf | null = useMemo(
    (): ChatSelf | null => chatSelf({ id: currentUserId, displayName: currentUserName }, currentUserCid),
    [currentUserId, currentUserName, currentUserCid],
  );
  // One roster for the node: the call rings it, and the chat counts receipts and members against it.
  const members: readonly WorkspaceMember[] | null = useNodeRoster(nodeId);
  const callRoster: RoomCallRoster = useDomainCallMembers(members);
  const names: ReadonlyMap<string, AppTabName> = useAppTabNames(appIdsOf(model.list));
  // Office chat is governed by the workspace permission system, not by group
  // roles, so its only two answers are the permission's.
  const send: ReturnType<typeof usePermission> = usePermission(nodeId, 'SendMessages');
  // Who may buy chat-document packs, as the share panel decides who may buy link packs.
  const managesSubscription: boolean = confirms(usePermission(WORKSPACE_ROOT_ID, 'ManageRoles'));

  // `permits`, not `allowed`: four states are not the answer "no", and this
  // site had three of them. See hooks/use-permission-result.ts.
  const sendRestriction: GroupRestriction = permits(send) ? 'allowed' : 'denied-by-role';

  // A refusal here removes the composer, and CI has now shown one happening to
  // a user who should have been able to send. `permits` is false only when an
  // answer arrived AND withheld the permission, so the useful thing to know is
  // what that answer said -- the role it came with, and which domain it was
  // about, since `hasPermission` falls back to the workspace root.
  //
  // Logged rather than shown: the reader is told "you do not have permission",
  // which is the truthful sentence for them; the role and the domain are for
  // whoever is reading a failing run.
  if (chatChannelId !== null && sendRestriction === 'denied-by-role') {
    // Tagged as before the tabs were generalised: the integration suite's console capture keys on it.
    debugLog(
      'OfficeChatTabs',
      'composer withheld',
      {
        nodeId,
        allowed: send.allowed,
        answered: send.answered,
        loading: send.loading,
        unanswered: send.unanswered,
      },
    );
  }

  const [documentBeside, setDocumentBeside] = useState<boolean>(false);
  const [rowPx, setRowPx] = useState<number | null>(null);
  const headerSlot: OfficeHeaderSlot | null = useContext(OfficeHeaderSlotContext);
  // A phone's bar never takes the tabs: they are its second row (owner, 2026-12), however short the row has become.
  const phone: boolean = useIsMobile();
  const inHeader: HTMLElement | null = !phone && documentBeside && headerSlot !== null && rowPx !== null && tabsFitBar(rowPx, headerSlot.room) ? headerSlot.element : null;
  // In a space's bar the row is only tabs: the calls stand in the bar, and the open tab's actions are rows of its "⋯", but for the page's Edit, at the row's end.
  const bar: OfficeBar | null = useContext(OfficeBarContext);
  const { actions, confirmation } = useTabActions(model, names);
  const tabActions: readonly (readonly MoreAction[])[] = useMemo(() => tabMoreActions(model, names, actions), [model, names, actions]);
  const handOver: OfficeBar['setTabActions'] | undefined = bar?.setTabActions;
  useEffect((): (() => void) | undefined => {
    if (handOver === undefined) return undefined;
    handOver(tabActions);
    return (): void => handOver([]);
  }, [handOver, tabActions]);
  // On a phone two call buttons nobody can press took 96px from the space's name: they are drawn once there is someone to call.
  const calls: JSX.Element | null = chatChannelId === null || (phone && callRoster.callable.length === 0) ? null : (
    <div className="flex flex-shrink-0 items-center">
      <GroupCallControls home={{ kind: 'node', roomId: chatChannelId, nodeId }} roomName={roomName} members={callRoster.callable} notConnected={callRoster.notConnected} />
    </div>
  );

  // The page's own action: with another tab on screen there is no page to edit.
  const editPage: JSX.Element | null = bar !== null && !bar.edit.editing && model.active === 'content' ? <EditPageButton edit={bar.edit} /> : null;

  const panel = (tab: NodeTab): ReactNode => {
    if (tab.kind === 'content') return contentView;
    if (tab.kind === 'chat') {
      return chatChannelId === null ? null : (
        <NodeChat nodeId={nodeId} channelId={chatChannelId} channelName={roomName} self={self} sendRestriction={sendRestriction} rules={rules} members={members} managesSubscription={managesSubscription} />
      );
    }
    return appPanel(tab.appId, names.get(tab.appId) ?? { label: tab.appId, known: false });
  };

  return (
    <div className="w-full min-w-0 h-full flex flex-col">
      {chatChannelId !== null && <RoomCallStrip roomId={chatChannelId} roomName={roomName} />}
      {chatChannelId !== null && <GroupCallDock roomId={chatChannelId} />}
      <Tabs
        // Controlled, and seeded from what this node was last left on (lib/node-tabs/tab-memory).
        // BaseOffice is keyed on the node id so that it remounts, and a selection kept in the
        // component instance threw a reader back to the page mid-conversation.
        value={model.active}
        onValueChange={(next: string): void => {
          const chosen: NodeTab | undefined = model.tabs.find((tab: NodeTab): boolean => tab.key === next);
          if (chosen !== undefined) model.select(chosen.key as NodeTabKey);
        }}
        className="w-full flex-1 min-h-0 flex flex-col"
      >
        {placed(inHeader, <TabRow
          inHeader={inHeader !== null}
          onWidth={setRowPx}
          tabs={model.tabs}
          names={names}
          onHide={actions.hide}
          menu={bar === null ? <TabMenu model={model} names={names} actions={actions} /> : null}
          onAdd={onAdd}
          trailing={bar === null ? calls : editPage}
        />)}
        {bar !== null && bar.calls !== null && calls !== null && createPortal(calls, bar.calls)}
        <TabNotices model={model} />
        {confirmation}
        <DocumentBesideContext.Provider value={setDocumentBeside}>
        {model.tabs.map((tab: NodeTab): JSX.Element => (
          <TabsContent
            key={tab.key}
            value={tab.key}
            className={panelOverflowClass(tab.kind)}
          >
            {panel(tab)}
          </TabsContent>
        ))}
        </DocumentBesideContext.Provider>
      </Tabs>
    </div>
  );
}
