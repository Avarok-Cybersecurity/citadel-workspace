/**
 * A node whose page is an installed app's (node-page-abi.md §3): the app fills the pane, with no
 * MDX chrome (no editor toolbar, no Edit button, no zone frame), under the node's breadcrumbs; the
 * node's chat and tabs stay where they always are (NodePane), with the app as its page.
 */
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import { readerIdentity, type ReaderIdentity, type TabIdentity } from '@/lib/tab-identity';
import type { NodeAppPage } from '@/lib/citadel-apps/node-app-metadata';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { AppPagePane } from '../office/app-zone/AppPagePane';
import { useChatSurface, type ChatSurface } from '../office/chat-surface';
import { OfficeBreadcrumbs } from '../office/OfficeBreadcrumbs';
import { NodePane } from '../office/tabs/NodePane';
import { SCROLLING_PANE } from '../office/tabs/panel-overflow';

interface AppNodePageProps {
  node: DomainNode;
  /** The install the node's `citadel_app` envelope (v2) binds it to. */
  page: NodeAppPage;
}

export function AppNodePage({ node, page }: AppNodePageProps): JSX.Element {
  const { state } = useWorkspace();
  const tabSession: TabIdentity | null = useTabIdentity();
  const chat: ChatSurface | null = useChatSurface(node.id, node);
  const reader: ReaderIdentity = readerIdentity(state.currentUser, tabSession);
  return (
    // The height the shell gives the page, as OfficeLayout: the shell knows about its top bar, the keyboard
    // and when the bar steps aside for someone typing (styles/keyboard.css). A height worked out here knew only the first two.
    <div className="group/space flex h-full flex-col overflow-hidden bg-background" data-testid="app-node-page" data-app-id={page.app}>
      <div className="flex min-h-[54px] items-center border-b border-border bg-card px-[18px] group-has-[[data-in-header=false]]/space:border-transparent max-md:px-[14px]" data-surface="over" data-while-typing="slim">
        <OfficeBreadcrumbs nodeId={node.id} current={node.name} currentMinPx={0} />
      </div>
      <div className={SCROLLING_PANE}>
        <NodePane
          nodeId={node.id}
          node={node}
          chat={chat}
          contentView={<AppPagePane page={page} />}
          roomName={node.name}
          reader={reader}
          readerCid={tabSession?.cid}
        />
      </div>
    </div>
  );
}
