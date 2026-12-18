/**
 * An in-memory TurnServersApi. It stands at the port boundary the section is written against (the
 * workspace server's WorkspaceTurn requests, lib/turn-servers/turn-servers-port.ts), not in place
 * of any production code: every component, hook, rule and toast under test is the shipped one. It
 * keeps the kernel's credential rules (workspace_turn/manage.rs, records.rs): an add needs
 * credentials, an update without any keeps the stored ones, new ones clear `rotate_advised`, and
 * every answer is the whole list without a credential, with the limits it serves (`limits`, which
 * a test may change) and the typed refusal the kernel sends. Test connection answers like the agent:
 * a per-URL report for a saved server, enabled or not. It records what it was sent so a test can
 * check credentials went in and never came back out.
 */
import type { WorkspaceTurnLimits, WorkspaceTurnRefusal, WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import type { TurnTestAttempt, TurnTestTransport } from 'citadel-internal-service-wasm-client';
import { TurnRefusedError } from '@/lib/turn-servers/refusal';
import type { TurnServersAnswer, TurnServersApi, TurnTestOutcome } from '@/lib/turn-servers/types';

export type RefusableCall = 'list' | 'add' | 'update' | 'remove';

/** A call's failure: a typed `Refused` answer, or no answer at all (the port's timeout). */
export type FakeFailure = { refusal: WorkspaceTurnRefusal; reason: string } | { silent: string };

/**
 * What this build's kernel serves (WorkspaceTurnLimits::current, workspace_turn.rs), so fixtures
 * look like a real answer; a test that is about a limit serves its own through `limits`.
 */
export const SERVED_LIMITS: Readonly<WorkspaceTurnLimits> = Object.freeze({
  max_servers: 16, max_urls: 8, max_label_chars: 40, max_region_chars: 40, min_rest_lifetime_secs: 60, max_rest_lifetime_secs: 86_400,
  min_shared_secret_chars: 16, max_shared_secret_chars: 512, min_password_chars: 8, max_password_chars: 256, max_username_chars: 256,
});

export interface FakeTurnServers extends TurnServersApi {
  added: WorkspaceTurnServerDraft[];
  updated: { id: string; draft: WorkspaceTurnServerDraft }[];
  /** The limits every answer carries. */
  limits: WorkspaceTurnLimits;
  /** The next call of this name fails so; null lets it through. */
  refuseNext: { [K in RefusableCall]: FakeFailure | null };
  /** The ids Test connection was asked about, in order. */
  tested: string[];
  /** The next test's answer; null answers with every URL allocated (`allocatedReport`). */
  nextTest: TurnTestOutcome | null;
  /** The next test gets no answer at all, failing with this message. */
  nextTestUnanswered: string | null;
}

const transportOf = (url: string): TurnTestTransport => (url.startsWith('turns:') ? 'Tls' : url.endsWith('?transport=tcp') ? 'Tcp' : 'Udp');

/** What the agent reports when every one of `server`'s URLs allocates: 38 ms, then 4 ms slower each. */
export function allocatedReport(server: WorkspaceTurnServer, cid: bigint = 0n): TurnTestOutcome {
  const attempts: TurnTestAttempt[] = server.urls.map((url: string, i: number): TurnTestAttempt => ({ url_index: i, transport: transportOf(url), allocated: true, elapsed_ms: 38 + 4 * i }));
  const reachable: TurnTestTransport[] = [...new Set(attempts.map((a: TurnTestAttempt): TurnTestTransport => a.transport ?? 'Udp'))];
  return { kind: 'report', report: { cid, request_id: null, server_id: server.id, allocation_ms: 38, reachable, attempts } };
}

export const OFFICE_TURN: WorkspaceTurnServer = {
  id: 'office', label: 'Office TURN', urls: ['turns:turn.example.org:5349?transport=tcp', 'turn:turn.example.org:3478?transport=udp'],
  region: 'Frankfurt', country: 'DE', priority: 'BeforeCitadel', enabled: true, credential_kind: 'SharedSecret', credential_lifetime_secs: 3600,
  has_credentials: true, rotate_advised: false,
};

/** A static pair a removed member may still hold. */
export const BRANCH_TURN: WorkspaceTurnServer = {
  id: 'branch', label: 'Branch office', urls: ['turn:198.51.100.7:3478?transport=udp'],
  region: null, country: null, priority: 'AfterCitadel', enabled: true, credential_kind: 'Static', credential_lifetime_secs: null,
  has_credentials: true, rotate_advised: true,
};

function applied(row: WorkspaceTurnServer, d: WorkspaceTurnServerDraft): WorkspaceTurnServer {
  const next: WorkspaceTurnServer = { ...row, label: d.label, urls: [...d.urls], region: d.region, country: d.country, priority: d.priority, enabled: d.enabled, credential_lifetime_secs: d.credential_lifetime_secs };
  if (d.credentials === null) return next;
  return { ...next, credential_kind: 'Static' in d.credentials ? 'Static' : 'SharedSecret', has_credentials: true, rotate_advised: false };
}

export function fakeTurnServers(initial: readonly WorkspaceTurnServer[]): FakeTurnServers {
  let rows: WorkspaceTurnServer[] = initial.map((r: WorkspaceTurnServer): WorkspaceTurnServer => ({ ...r }));
  const answer = (): TurnServersAnswer => ({ servers: rows.map((r: WorkspaceTurnServer): WorkspaceTurnServer => ({ ...r, urls: [...r.urls] })), limits: { ...api.limits } });
  const refuse = (name: RefusableCall): void => {
    const failure: FakeFailure | null = api.refuseNext[name];
    if (failure === null) return;
    api.refuseNext[name] = null;
    throw 'silent' in failure ? new Error(failure.silent) : new TurnRefusedError(failure.refusal, failure.reason);
  };
  const mustExist = (id: string): void => {
    if (!rows.some((r: WorkspaceTurnServer): boolean => r.id === id)) throw new TurnRefusedError('NotFound', 'no TURN server has that id');
  };
  const api: FakeTurnServers = {
    added: [], updated: [], tested: [], nextTest: null, nextTestUnanswered: null, limits: { ...SERVED_LIMITS }, refuseNext: { list: null, add: null, update: null, remove: null },
    list: async (): Promise<TurnServersAnswer> => { refuse('list'); return answer(); },
    add: async (draft: WorkspaceTurnServerDraft): Promise<TurnServersAnswer> => {
      refuse('add');
      if (draft.credentials === null) throw new TurnRefusedError('Invalid', 'credentials: required for a new server');
      if (rows.length >= api.limits.max_servers) throw new TurnRefusedError('Limit', `a workspace may have at most ${api.limits.max_servers} TURN servers`);
      api.added.push(draft);
      const blank: WorkspaceTurnServer = { ...OFFICE_TURN, id: `t${rows.length + 1}`, rotate_advised: false };
      rows = [...rows, applied(blank, draft)];
      return answer();
    },
    update: async (id: string, draft: WorkspaceTurnServerDraft): Promise<TurnServersAnswer> => {
      refuse('update');
      mustExist(id);
      api.updated.push({ id, draft });
      rows = rows.map((r: WorkspaceTurnServer): WorkspaceTurnServer => (r.id === id ? applied(r, draft) : r));
      return answer();
    },
    remove: async (id: string): Promise<TurnServersAnswer> => {
      refuse('remove');
      mustExist(id);
      rows = rows.filter((r: WorkspaceTurnServer): boolean => r.id !== id);
      return answer();
    },
    test: async (id: string): Promise<TurnTestOutcome> => {
      api.tested.push(id);
      const unanswered: string | null = api.nextTestUnanswered;
      if (unanswered !== null) { api.nextTestUnanswered = null; throw new Error(unanswered); }
      const row: WorkspaceTurnServer | undefined = rows.find((r: WorkspaceTurnServer): boolean => r.id === id);
      if (row === undefined) return { kind: 'refused', refusal: { NoCredentials: { reason: 'no TURN server has that id' } } };
      const next: TurnTestOutcome | null = api.nextTest;
      api.nextTest = null;
      return next ?? allocatedReport(row);
    },
  };
  return api;
}
