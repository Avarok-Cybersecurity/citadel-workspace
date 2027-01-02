/**
 * The published page's requests on one session. An answer names its node, so another page's (or
 * another tab's about another node) is not taken for this one's.
 */
import { askOnSession, oneAtATime, type SessionAnswer, type SessionAskDeps } from '@/lib/websocket/ask-on-session';
import type { PublishContent, PublishingRequest, PublishingState, WorkspaceProtocolRequest, WorkspaceProtocolResponse } from 'citadel-workspace-client-ts';
import { PublishRefusedError, type PublishingApi } from './types';

export type PublishingWireRequest = Extract<WorkspaceProtocolRequest, { Publishing: unknown }>;

/** The answer about `nodeId`, or null for any other response. */
export function readPublishingAnswer(response: WorkspaceProtocolResponse | null, nodeId: string): SessionAnswer<PublishingState> | null {
  if (response === null || typeof response !== 'object' || !('Publishing' in response)) return null;
  const answer: Extract<WorkspaceProtocolResponse, { Publishing: unknown }>['Publishing'] = response.Publishing;
  if ('State' in answer) return answer.State.node_id === nodeId ? { value: answer.State } : null;
  const { node_id, refusal, reason } = answer.Refused;
  return node_id === nodeId ? { refused: new PublishRefusedError(refusal, reason) } : null;
}

export function publishingPort(cid: bigint, nodeId: string, deps: SessionAskDeps<PublishingWireRequest>): PublishingApi {
  const queued: ReturnType<typeof oneAtATime> = oneAtATime();
  const read = (response: WorkspaceProtocolResponse | null): SessionAnswer<PublishingState> | null => readPublishingAnswer(response, nodeId);
  const one = (request: PublishingRequest): Promise<PublishingState> =>
    queued((): Promise<PublishingState> => askOnSession(cid, deps, { Publishing: request }, read));
  return {
    read: (): Promise<PublishingState> => one({ Read: { node_id: nodeId } }),
    saveDraft: (content: PublishContent, replaces: string | null): Promise<PublishingState> => one({ SaveDraft: { node_id: nodeId, content, replaces } }),
    publish: (draftHash: string): Promise<PublishingState> => one({ Publish: { node_id: nodeId, draft_hash: draftHash } }),
    restore: (releaseId: string): Promise<PublishingState> => one({ Restore: { node_id: nodeId, release_id: releaseId } }),
    takeDown: (): Promise<PublishingState> => one({ TakeDown: { node_id: nodeId } }),
  };
}
