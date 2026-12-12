/**
 * Asking the local agent to open a file it saved with the computer's default app, or to show it
 * in its folder: InternalServiceRequest::ReceivedFileAction, answered by ReceivedFileActionSuccess
 * or ReceivedFileActionFailure with the same request_id.
 *
 * The file is named by the key the agent itself reported (the session, the peer it came from,
 * the path the agent saved it under); the agent opens only a file it recorded, inside its
 * transfer folder, and refuses programs and scripts (citadel-internal-service
 * kernel/requests/file/received_action.rs). Which types it refuses is the agent's to say:
 * `Inspect` asks, and the dialog offers Open or "Reveal in folder" from the answer.
 *
 * Pure (SBIO): agent-file-action-io.ts sends and listens.
 */
import type { InternalServiceRequest, ReceivedFileActionKind, ReceivedFileRefusal } from 'citadel-internal-service-wasm-client';

/** A file the agent saved, by the key it reported. `peerCid` is null for a pull from the server. */
export interface AgentFileKey {
  readonly cid: bigint;
  readonly peerCid: bigint | null;
  readonly savedPath: string;
  /** The transfer that brought it, which tells files of one name apart; null for a pull, and where it was not kept. */
  readonly transfer: bigint | null;
}

export type AgentFileAnswer =
  | { readonly kind: 'done'; readonly openable: boolean }
  | { readonly kind: 'refused'; readonly refusal: ReceivedFileRefusal; readonly message: string };

export function agentFileActionRequest(requestId: string, key: AgentFileKey, action: ReceivedFileActionKind): InternalServiceRequest {
  return {
    ReceivedFileAction: { request_id: requestId, cid: key.cid, peer_cid: key.peerCid, virtual_directory: key.savedPath, action, object_id: key.transfer },
  };
}

const REFUSALS: readonly ReceivedFileRefusal[] = ['NotReceived', 'Gone', 'Replaced', 'OutsideTransfers', 'NotAFile', 'Executable', 'LaunchFailed', 'NoFilesystem', 'HeldElsewhere'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isRefusal = (value: unknown): value is ReceivedFileRefusal => REFUSALS.includes(value as ReceivedFileRefusal);

/** This request's answer in an agent message, or null when the message is not one. */
export function agentFileActionAnswer(message: unknown, requestId: string): AgentFileAnswer | null {
  if (!isRecord(message)) return null;
  const success: unknown = message.ReceivedFileActionSuccess;
  if (isRecord(success) && success.request_id === requestId) {
    if (typeof success.openable !== 'boolean') return { kind: 'refused', refusal: 'LaunchFailed', message: 'the agent answered in a shape this app does not read' };
    return { kind: 'done', openable: success.openable };
  }
  const failure: unknown = message.ReceivedFileActionFailure;
  if (isRecord(failure) && failure.request_id === requestId) {
    const refusal: ReceivedFileRefusal = isRefusal(failure.refusal) ? failure.refusal : 'LaunchFailed';
    return { kind: 'refused', refusal, message: typeof failure.message === 'string' ? failure.message : 'the agent refused' };
  }
  return null;
}

/** What the person is told when the agent refuses: a sentence, never the raw answer alone. */
export function refusalSentence(answer: Extract<AgentFileAnswer, { kind: 'refused' }>): string {
  switch (answer.refusal) {
    case 'Executable': return 'This is a program or script, so it is not opened from here. Use Reveal in folder to find it.';
    case 'Gone': return 'This file is no longer on this computer: it was deleted or moved after it arrived.';
    case 'Replaced': return 'This file was changed after it arrived, so it is not opened from here.';
    case 'NotReceived': return 'Your agent has no record of saving this file. Download it again to open it.';
    case 'HeldElsewhere': return answer.message;
    case 'NoFilesystem': return 'Your agent keeps no files on this computer.';
    case 'LaunchFailed': return `Your computer could not open it: ${answer.message}`;
    case 'OutsideTransfers':
    case 'NotAFile': return 'This is not a file your agent saved, so it is not opened from here.';
  }
}
