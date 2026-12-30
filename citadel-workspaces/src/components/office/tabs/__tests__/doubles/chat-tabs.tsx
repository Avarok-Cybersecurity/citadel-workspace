/**
 * TEST DOUBLE: a node pane with chat on and no app tabs, its model built by the real
 * `useNodeTabs` from the metadata given. The writer refuses: these tests are about which tab
 * is open, and a write reaching it would be a test that changed something it did not mean to.
 */
import type { ReactNode } from 'react';
// Installs not known: every stored tab shows (installed-tabs.ts); these are about the stored list.
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { NodeTabs } from '../../NodeTabs';
import { useNodeTabs, type NodeTabsModel, type NodeTabsWriter } from '../../use-node-tabs';
import { pageScreen } from '@/lib/fullscreen/page-screen';

const REFUSING_WRITER: NodeTabsWriter = {
  writeNodeTabs: (): Promise<void> => Promise.reject(new Error('this test writes no tabs')),
  setDefaultAppTabs: (): Promise<void> => Promise.reject(new Error('this test writes no tabs')),
};

/** A workspace whose default is "no app tabs": chosen, so no notice is drawn. */
const NO_DEFAULT_APP_TABS: Record<string, unknown> = { default_app_tabs: [] };

export function ChatTabs({ nodeId, chatChannelId, contentView }: { nodeId: string; chatChannelId: string; contentView?: ReactNode }): JSX.Element {
  const model: NodeTabsModel = useNodeTabs({
    nodeId,
    chatEnabled: true,
    nodeMetadata: undefined,
    workspaceMetadata: NO_DEFAULT_APP_TABS, here: INSTALLS_UNKNOWN,
    writer: REFUSING_WRITER,
    memory: null,
  });
  return (
    <NodeTabs screen={pageScreen}
      model={model}
      contentView={contentView ?? <div data-testid="the-document" />}
      chatChannelId={chatChannelId}
      nodeId={nodeId}
      roomName="Random"
      currentUserId="1"
      currentUserName="alice"
      currentUserCid={1n}
      rules={null}
      appPanel={(): null => null}
      desktopPanel={null}
    />
  );
}
