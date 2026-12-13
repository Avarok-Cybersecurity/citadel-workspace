/**
 * The scratchpad: the shared chat pane over the account's conversation with itself, with its own
 * header. The same composer, formatting, edits, deletes, replies, documents and files as a direct
 * chat; none of a direct chat's peer machinery (connection route, supervisor, pause, call,
 * screenshot notice, chat interest), because those all address the peer, and there is none.
 */
import { foldersRecentStore } from '@/lib/chat/recent/agent-recent-store';
import { deviceTabMemory } from '@/lib/chat/tab-memory/tab-memory-device';
import { useCallback, useEffect, useMemo } from 'react';
import type { ConversationPlace } from '@/lib/citadel-apps/placement';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { peerOpeningPorts } from '@/components/p2p/chat-document/use-chat-documents';
import { P2PMessengerManager } from '@/lib/p2p/p2p-messenger-manager';
import { createScratchpadTransport, scratchpadGate } from '@/lib/chat/transport/scratchpad-transport';
import { scratchpadBlobs } from '@/lib/scratchpad/scratchpad-blobs';
import { agentLocalDb } from '@/lib/host-ports/agent-local-db';
import { sha256Hex } from '@/lib/chat/attachments/attachment-wire';
import { readBrowserFile } from '@/lib/chat/transport/node-chat-io';
import { agentKeepsNotesToSelf } from '@/lib/agent-conversations/capabilities';
import { SCRATCHPAD_TITLE } from '@/lib/scratchpad/self-conversation';
import { errorLog } from '@/lib/debug-config';
import type { ChatSelf, ChatTransport } from '@/lib/chat/transport/chat-transport';
import type { GroupRestriction } from '@/components/chat/group-restriction';
import type { ValueStore } from '@/lib/value-store';
import { ScratchpadHeader } from './ScratchpadHeader';
import { ScratchpadAsks, type ScratchpadAsksProps } from './ScratchpadAsks';
import type { AdminRequestsResponse } from 'citadel-workspace-client-ts';
import { sessionAppsTransport } from '@/lib/citadel-apps/apps-api';
import { openAppStore } from '@/lib/citadel-apps/app-store-request';
import { eventEmitter } from '@/lib/event-emitter';
import { browserLocalSendIds } from '@/lib/chat/transport/browser-local-send-ids';

interface ScratchpadChatProps {
  /** The account's own cid: the scratchpad is its conversation with itself. */
  cid: bigint;
  username: string;
  displayName: string;
}

/** The Scratchpad holds the apps installed just for this member, as its tabs. */
const JUST_ME: ConversationPlace = { kind: 'me' };

export function ScratchpadChat({ cid, username, displayName }: ScratchpadChatProps): JSX.Element {
  const gate: ValueStore<GroupRestriction> = useMemo((): ValueStore<GroupRestriction> => scratchpadGate(cid), [cid]);
  useEffect((): (() => void) => {
    let live: boolean = true;
    agentKeepsNotesToSelf().then(
      (keeps: boolean): void => { if (live) gate.set(keeps ? 'allowed' : 'needs-agent-update'); },
      // Unanswered: every write is refused at the agent seam anyway (agent-actions.ts), so the gate is left as it is.
      (error: unknown): void => errorLog('ScratchpadChat', 'the agent did not say whether it keeps notes to self', error),
    );
    return (): void => { live = false; };
  }, [gate]);
  const transport: ChatTransport = useMemo((): ChatTransport => {
    const self: ChatSelf = { cid, username, displayName };
    return createScratchpadTransport({
      messenger: P2PMessengerManager.getInstance(),
      self,
      local: browserLocalSendIds,
      opening: peerOpeningPorts({ cid, name: SCRATCHPAD_TITLE, username }),
      blobs: scratchpadBlobs(cid, agentLocalDb, sha256Hex),
      readFile: readBrowserFile,
      sendGate: gate,
      recent: foldersRecentStore((): readonly bigint[] => []),
      tabMemory: deviceTabMemory,
    });
  }, [cid, username, displayName, gate]);
  return <ScratchpadPane transport={transport} asks={SESSION_ASKS} />;
}

/** The requests waiting for this person, over the session's apps transport. */
const SESSION_ASKS: ScratchpadAsksProps = {
  transport: sessionAppsTransport,
  openRequests: (): void => openAppStore({ kind: 'requests' }),
  onNudge: (reread: () => void): (() => void) => eventEmitter.on('workspace:admin-requests', (event: { answer: AdminRequestsResponse } | undefined): void => {
    if (event?.answer === 'Waiting') reread();
  }),
};

/** The scratchpad as it is shown, over any scratchpad transport (the polish harness renders this). */
export function ScratchpadPane({ transport, asks }: { transport: ChatTransport; asks: ScratchpadAsksProps }): JSX.Element {
  const header: () => JSX.Element = useCallback((): JSX.Element => <><ScratchpadHeader /><ScratchpadAsks {...asks} /></>, [asks]);
  return <ChatPane transport={transport} pause={null} header={header} titleBarNote={null} apps={JUST_ME} />;
}
