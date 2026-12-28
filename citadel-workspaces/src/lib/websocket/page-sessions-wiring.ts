/**
 * The sessions this browser signed in on the installed agent (mobile-onboarding/page-sessions.ts),
 * bound to this page: kept sealed in its storage, asked of the leader's client, given back each
 * time the page is on that agent. Loaded with
 * on-the-installed-agent.ts.
 */
import { decode as cborDecode, encode as cborEncode } from 'cbor-x';
import type { AccountRecord, InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import type { ResponseType, WorkspaceClient } from 'citadel-workspace-client-ts';
import { traceConnection } from '../bug-report/connection-trace';
import { eventEmitter } from '../event-emitter';
import { IN_PAGE_AGENT } from '../mobile-onboarding/in-page-agent';
import type { KeptSessionsBack } from '../mobile-onboarding/kept-sessions-back';
import { keepPageSessions, type PageSessions, type SessionsKept } from '../mobile-onboarding/page-sessions';
import { PAGE_CLOCK } from '../mobile-onboarding/resolve-agent-transport';
import { transportReadiness, type TransportReadiness } from '../mobile-onboarding/transport-readiness';
import { browserSealedSecrets, openSecret, sealSecret, type SealedSecretStorage, type SealedSlot } from '../sealed-secret';
import { websocketService } from '../websocket-service';
import { leaderClientAgent } from './leader-client-agent';
import { LEADER_WIRE_EVENT } from './leader-inbound-handler';
import { keptSessionsBackToken, mirrorFailureToken } from './mirror-trace';
import { PAGE_MIRROR_STEPS } from './page-mirror-steps';

const SLOT: SealedSlot = { keyId: 'agent-sessions:key', id: 'agent-sessions:kept', purpose: 'citadel-agent-sessions' };

/** CBOR reads a small number back as a number, and every one of a record's is a bigint. */
function asKept({ key, generation, bytes }: AccountRecord): AccountRecord[] {
  if (typeof key !== 'object' || !('KeptSession' in key)) return [];
  return [{ key: { KeptSession: { cid: BigInt(key.KeptSession.cid) } }, generation: { lease: BigInt(generation.lease), seq: BigInt(generation.seq) }, bytes }];
}

export function sealedSessions(storage: SealedSecretStorage): SessionsKept {
  return {
    load: async (): Promise<readonly AccountRecord[]> => {
      const kept: Uint8Array | null = await openSecret(storage, SLOT);
      return kept === null ? [] : (cborDecode(kept) as AccountRecord[]).flatMap(asKept);
    },
    save: (records: readonly AccountRecord[]): Promise<void> =>
      records.length === 0 ? storage.delete(SLOT.id) : sealSecret(storage, SLOT, cborEncode(records)),
  };
}

const CHANGED: readonly string[] = ['ConnectSuccess', 'SessionAttached', 'DeregisterSuccess', 'RemoveLocalAccountSuccess'] satisfies readonly ResponseType[];

/** Whether `message` says that an account was signed in to or out of, and not that a peer left. */
export function changesSessions(message: InternalServiceResponse): boolean {
  if (typeof message !== 'object') return false;
  if ('DisconnectNotification' in message) return (message.DisconnectNotification.peer_cid ?? null) === null;
  return CHANGED.some((kind: string): boolean => kind in message);
}

export function pageSessions(): PageSessions {
  const sessions: PageSessions = keepPageSessions({
    kept: sealedSessions(browserSealedSecrets),
    installed: leaderClientAgent((): WorkspaceClient | null => websocketService.client),
    leaseTtlMs: BigInt(IN_PAGE_AGENT.leaseTtlMs),
    signInWithinMs: PAGE_MIRROR_STEPS.signInWithinMs,
    clock: PAGE_CLOCK,
    onBack: (back: KeptSessionsBack): void => {
      if (back.kind === 'no-browser-copy') return;
      traceConnection('page-sessions', keptSessionsBackToken(back));
      if (back.kind === 'failed') console.error('The sessions this page kept could not be given back to the Citadel Agent:', back.error);
    },
    onNotKept: (error: unknown): void => traceConnection('page-sessions', `not-kept:${mirrorFailureToken(error)}`),
  });
  PAGE_MIRROR_STEPS.watchBinding(sessions.bound, sessions.left);
  const now: TransportReadiness = transportReadiness.get();
  if (now.kind === 'ready' && now.mode === 'loopback') sessions.bound();
  eventEmitter.on<InternalServiceResponse>(LEADER_WIRE_EVENT, (message: InternalServiceResponse): void => {
    if (changesSessions(message)) void sessions.changed();
  });
  return sessions;
}
