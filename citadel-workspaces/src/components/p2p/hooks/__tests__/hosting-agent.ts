/**
 * The stand-ins the read tests share: a fake agent that hosts the account and
 * answers ConversationMarkRead and GetAccountPreferences (a notice for the
 * account reads its preview setting, account-preview.ts), and `document.hasFocus`, the browser fact the
 * read gate depends on. Everything else those tests run is production code.
 */
import { vi } from 'vitest';
import { act } from '@testing-library/react';
import type { ConfigCommand, InternalServiceRequest, InternalServiceResponse } from 'citadel-workspace-client-ts';
import type { AccountPreferences } from 'citadel-internal-service-wasm-client';
import { P2PMessengerManager } from '@/lib/p2p';
import { registerConversationSender } from '@/lib/agent-conversations/requests';
import { registerCapabilityRoute, forgetCapabilities, declareOnLeaderSocket, watchGreeting, type DeclaringClient, type Greeting } from '@/lib/agent-conversations/capabilities';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance';

export const PEER: bigint = 77n;
export const OWN: bigint = 5n;
const PREFERENCES: AccountPreferences = { send_read_receipts: true, accept_requests_from_strangers: true, notify_on_screenshot: false, notification_preview: 'SenderOnly', retention: [], security_minimums: [] };

export interface HostingAgent {
  /** Whether the window has the keyboard. */
  setFocused: (focused: boolean) => void;
  /** Forget what was sent so far. */
  clear: () => void;
  /** The ConversationMarkRead requests that reached the agent. */
  markReads: () => unknown[];
  /** What each ReportFocus said, in order. */
  focusReports: () => Array<{ session_cid: bigint; peer_cid: bigint | null; focused: boolean }>;
}

type FocusReport = Extract<ConfigCommand, { ReportFocus: unknown }>['ReportFocus'];
function focusReportOf(request: Record<string, unknown>): FocusReport | null {
  const command: unknown = (request.ConnectionManagement as { management_command?: { ReportFocus?: FocusReport } } | undefined)?.management_command;
  return (command as { ReportFocus?: FocusReport } | undefined)?.ReportFocus ?? null;
}

function fakeAgentSocket(): DeclaringClient {
  let match: ((m: InternalServiceResponse) => unknown) | null = null;
  let settle: ((v: unknown) => void) | null = null;
  return {
    async sendDirectToInternalService(request: InternalServiceRequest): Promise<void> {
      const id: unknown = (request as { ConnectionManagement: { request_id: string } }).ConnectionManagement.request_id;
      settle?.(match?.({ AgentCapabilities: { request_id: id } } as unknown as InternalServiceResponse));
    },
    nextResponse<T>(extract: (m: InternalServiceResponse) => T | undefined): Promise<T> {
      match = extract;
      return new Promise<T>((resolve) => { settle = resolve as (v: unknown) => void; });
    },
  };
}

export async function installHostingAgent(): Promise<HostingAgent> {
  forgetCapabilities();
  registerCapabilityRoute({ isLeader: () => true, askLeader: async () => ({ supervisesP2p: false, stagesUploads: false, nativePicker: false, takesConsole: false, noticesHeard: false, appNotices: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, handsBackRedirects: false, opensPublicWeb: false }) });
  const greeting: Greeting = watchGreeting();
  greeting.observe({ ServiceConnectionAccepted: { cid: 0n, request_id: null } } as never);
  await declareOnLeaderSocket(fakeAgentSocket(), greeting);
  instanceManager.setCid(OWN);
  let sent: Array<Record<string, unknown>> = [];
  let focused: boolean = false;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    sent.push(request);
    const [variant, body] = Object.entries(request)[0] as [string, { request_id: string }];
    if (variant === 'ConversationMarkRead') {
      queueMicrotask(() => eventEmitter.emit('websocket-message', { ConversationUpdated: { request_id: body.request_id, message: null } }));
    }
    if (variant === 'GetAccountPreferences') {
      queueMicrotask(() => eventEmitter.emit('websocket-message', { AccountPreferencesResponse: { request_id: body.request_id, cid: OWN, preferences: PREFERENCES } }));
    }
  });
  vi.spyOn(P2PMessengerManager.getInstance(), 'waitForReady').mockResolvedValue(undefined as never);
  return {
    setFocused: (f: boolean): void => { focused = f; },
    clear: (): void => { sent = []; },
    markReads: (): unknown[] => sent.filter((r) => 'ConversationMarkRead' in r),
    focusReports: (): FocusReport[] => sent.map(focusReportOf).filter((r): r is FocusReport => r !== null),
  };
}

export const settle = async (): Promise<void> => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
