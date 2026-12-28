/**
 * The one module that joins the network path UI to the agent (feat/topology-p1's variants): what
 * feeds the store, and what sends PinPath / UnpinPath.
 *
 * While a dialog follows a session it asks GetNetworkTopology (the snapshot and every current
 * selection) and then reads each NetworkTopologyNotification and PathSelectionNotification the
 * router delivers to this tab (routing-rules: both are CID-routed, so only this tab's sessions'
 * arrive). A pin's answer only says the agent holds it; what the panel shows changes with the
 * PathSelectionNotification that follows.
 */
import type { InternalServiceRequest, InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import { eventEmitter } from '@/lib/event-emitter';
import { warnLog } from '@/lib/debug-config';
import { conversationSender, answerTo, type RequestSender } from '@/lib/agent-conversations/sender';
import { requestResponse } from '@/lib/websocket/request-response';
import { TIMEOUT } from '@/lib/timeout-constants';
import { wireClassOf } from './graph';
import type { NetworkPathAgent, RouteChoiceAgent } from './commands';
import type { PathCommand } from './selection';
import { networkPathStore } from './session-network';
import { callRelayFor } from '@/lib/ice-servers/call-relay';

type Request = Extract<InternalServiceRequest, { GetNetworkTopology: unknown } | { PinPath: unknown } | { UnpinPath: unknown }>;
type Answer = InternalServiceResponse;
type Variant<K extends string> = Extract<Answer, Record<K, unknown>> extends Record<K, infer V> ? V : never;

function ask<T>(request: Request, requestId: string, success: string, failure: string, read: (answer: Record<string, unknown>) => T): Promise<T> {
  const send: RequestSender | null = conversationSender();
  if (send === null) return Promise.reject(new Error('the websocket service is not ready'));
  const operationName: string = Object.keys(request)[0];
  return requestResponse<T>({
    request, requestId, timeoutMs: TIMEOUT.NETWORK_PATH_REQUEST_MS, operationName,
    sendRequest: (r: unknown, id?: string): Promise<void> => send(r as Record<string, unknown>, id),
    matcher: {
      matchSuccess: (m: Record<string, unknown>): T | undefined => { const a: Record<string, unknown> | undefined = answerTo(m, success, requestId); return a === undefined ? undefined : read(a); },
      matchFailure: (m: Record<string, unknown>): string | undefined => { const a: Record<string, unknown> | undefined = answerTo(m, failure, requestId); return a === undefined ? undefined : String(a.message); },
    },
  });
}

function requestFor(sessionCid: bigint, command: PathCommand, requestId: string): Request {
  const traffic_class: ReturnType<typeof wireClassOf> = wireClassOf(command.cls);
  return command.kind === 'pin'
    ? { PinPath: { request_id: requestId, cid: sessionCid, peer_cid: command.peerCid, traffic_class, path: command.category } }
    : { UnpinPath: { request_id: requestId, cid: sessionCid, peer_cid: command.peerCid, traffic_class } };
}

async function send(sessionCid: bigint, command: PathCommand): Promise<void> {
  const requestId: string = crypto.randomUUID();
  const [success, failure] = command.kind === 'pin' ? ['PinPathSuccess', 'PinPathFailure'] : ['UnpinPathSuccess', 'UnpinPathFailure'];
  await ask(requestFor(sessionCid, command, requestId), requestId, success, failure, (): true => true);
}

/** A notification's body under its variant, bare or under `Response`. */
function bodyOf<K extends 'NetworkTopologyNotification' | 'PathSelectionNotification'>(message: Record<string, unknown>, variant: K): Variant<K> | undefined {
  const outer: Record<string, unknown> = (message.Response as Record<string, unknown> | undefined) ?? message;
  const v: unknown = outer[variant];
  return typeof v === 'object' && v !== null ? (v as Variant<K>) : undefined;
}

/** The session's network as the agent holds it now. `once`: the agent starts sending no changes for it. */
function askNetwork(sessionCid: bigint, once: boolean): Promise<Variant<'GetNetworkTopologySuccess'>> {
  const requestId: string = crypto.randomUUID();
  return ask({ GetNetworkTopology: { request_id: requestId, cid: sessionCid, ...(once ? { once } : {}) } }, requestId, 'GetNetworkTopologySuccess', 'GetNetworkTopologyFailure',
    (a: Record<string, unknown>): Variant<'GetNetworkTopologySuccess'> => a as Variant<'GetNetworkTopologySuccess'>);
}

async function refresh(sessionCid: bigint): Promise<void> {
  const answer: Variant<'GetNetworkTopologySuccess'> = await askNetwork(sessionCid, false);
  networkPathStore.ingestAnswer(sessionCid, answer.topology, answer.selections);
}

/** Feeds the store for one session until the returned function is called. */
function follow(sessionCid: bigint): () => void {
  const onMessage = (message: Record<string, unknown>): void => {
    const topology: Variant<'NetworkTopologyNotification'> | undefined = bodyOf(message, 'NetworkTopologyNotification');
    if (topology !== undefined && topology.cid === sessionCid) networkPathStore.ingestTopology(sessionCid, topology.topology);
    const selection: Variant<'PathSelectionNotification'> | undefined = bodyOf(message, 'PathSelectionNotification');
    if (selection !== undefined && selection.cid === sessionCid) networkPathStore.ingestSelection(sessionCid, selection.selection);
  };
  eventEmitter.on('websocket-message', onMessage);
  refresh(sessionCid).catch((error: unknown): void => { warnLog('NetworkPath', 'the agent sent no network map; the dialog says so', error); });
  return (): void => { eventEmitter.off('websocket-message', onMessage); };
}

/** The agent's current selections for a session, asked once (the chat header's missing route). */
export async function currentSelections(sessionCid: bigint): Promise<Variant<'GetNetworkTopologySuccess'>['selections']> {
  return (await askNetwork(sessionCid, true)).selections;
}

/**
 * The choices in force, asked once, then each change of one. The agent sends changes for a session
 * whose network was opened since it began, which is the only place a route is chosen.
 */
function followChoices(sessionCid: bigint): () => void {
  const onMessage = (message: Record<string, unknown>): void => {
    const selection: Variant<'PathSelectionNotification'> | undefined = bodyOf(message, 'PathSelectionNotification');
    if (selection !== undefined && selection.cid === sessionCid) networkPathStore.ingestSelection(sessionCid, selection.selection);
  };
  eventEmitter.on('websocket-message', onMessage);
  currentSelections(sessionCid)
    .then((selections): void => networkPathStore.ingestSelections(sessionCid, selections))
    .catch((error: unknown): void => { warnLog('NetworkPath', 'the agent did not say which routes were chosen', error); });
  return (): void => { eventEmitter.off('websocket-message', onMessage); };
}

/**
 * The relay lookup PeerConnect and calls use, asked from this window: a leader sends it on its own
 * socket, a follower through its leader, and either records the answer (relay-lookups.ts). The
 * servers themselves stay in the lookup's memory cache; the dialog reads only what was answered.
 */
async function askRelays(sessionCid: bigint): Promise<void> {
  await callRelayFor(sessionCid);
}

export const networkPathAgent: NetworkPathAgent = { follow, refresh, send, askRelays };
export const routeChoiceAgent: RouteChoiceAgent = { followChoices, send };
