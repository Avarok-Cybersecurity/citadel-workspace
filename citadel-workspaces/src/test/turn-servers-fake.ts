/**
 * An in-memory TurnServersApi. It stands at the port boundary the section is written against (the
 * workspace server's WorkspaceTurn requests, lib/turn-servers/turn-servers-port.ts), not in place
 * of any production code: every component, hook, rule and toast under test is the shipped one. It
 * keeps the kernel's credential rules (workspace_turn/manage.rs, records.rs): an add needs
 * credentials, an update without any keeps the stored ones, new ones clear `rotate_advised`, and
 * every answer is the whole list without a credential. It records what it was sent so a test can
 * check credentials went in and never came back out.
 */
import type { WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import type { TurnServersApi } from '@/lib/turn-servers/types';

export type RefusableCall = 'list' | 'add' | 'update' | 'remove';

export interface FakeTurnServers extends TurnServersApi {
  added: WorkspaceTurnServerDraft[];
  updated: { id: string; draft: WorkspaceTurnServerDraft }[];
  /** The next call of this name is refused with this reason, as `Refused { reason }`; null lets it through. */
  refuseNext: { [K in RefusableCall]: string | null };
}

export const OFFICE_TURN: WorkspaceTurnServer = {
  id: 'office', label: 'Office TURN', urls: ['turns:turn.example.org:5349?transport=tcp', 'turn:turn.example.org:3478?transport=udp'],
  region: 'EU-West', priority: 'BeforeCitadel', enabled: true, credential_kind: 'SharedSecret', credential_lifetime_secs: 3600,
  has_credentials: true, rotate_advised: false,
};

/** A static pair a removed member may still hold. */
export const BRANCH_TURN: WorkspaceTurnServer = {
  id: 'branch', label: 'Branch office', urls: ['turn:198.51.100.7:3478?transport=udp'],
  region: 'US-East', priority: 'AfterCitadel', enabled: true, credential_kind: 'Static', credential_lifetime_secs: null,
  has_credentials: true, rotate_advised: true,
};

function applied(row: WorkspaceTurnServer, d: WorkspaceTurnServerDraft): WorkspaceTurnServer {
  const next: WorkspaceTurnServer = { ...row, label: d.label, urls: [...d.urls], region: d.region, priority: d.priority, enabled: d.enabled, credential_lifetime_secs: d.credential_lifetime_secs };
  if (d.credentials === null) return next;
  return { ...next, credential_kind: 'Static' in d.credentials ? 'Static' : 'SharedSecret', has_credentials: true, rotate_advised: false };
}

export function fakeTurnServers(initial: readonly WorkspaceTurnServer[]): FakeTurnServers {
  let rows: WorkspaceTurnServer[] = initial.map((r: WorkspaceTurnServer): WorkspaceTurnServer => ({ ...r }));
  const answer = (): WorkspaceTurnServer[] => rows.map((r: WorkspaceTurnServer): WorkspaceTurnServer => ({ ...r, urls: [...r.urls] }));
  const refuse = (name: RefusableCall): void => {
    const reason: string | null = api.refuseNext[name];
    if (reason === null) return;
    api.refuseNext[name] = null;
    throw new Error(reason);
  };
  const api: FakeTurnServers = {
    added: [], updated: [], refuseNext: { list: null, add: null, update: null, remove: null }, test: null,
    list: async (): Promise<WorkspaceTurnServer[]> => { refuse('list'); return answer(); },
    add: async (draft: WorkspaceTurnServerDraft): Promise<WorkspaceTurnServer[]> => {
      refuse('add');
      if (draft.credentials === null) throw new Error('credentials: required for a new server');
      api.added.push(draft);
      const blank: WorkspaceTurnServer = { ...OFFICE_TURN, id: `t${rows.length + 1}`, rotate_advised: false };
      rows = [...rows, applied(blank, draft)];
      return answer();
    },
    update: async (id: string, draft: WorkspaceTurnServerDraft): Promise<WorkspaceTurnServer[]> => {
      refuse('update');
      if (!rows.some((r: WorkspaceTurnServer): boolean => r.id === id)) throw new Error('no TURN server has that id');
      api.updated.push({ id, draft });
      rows = rows.map((r: WorkspaceTurnServer): WorkspaceTurnServer => (r.id === id ? applied(r, draft) : r));
      return answer();
    },
    remove: async (id: string): Promise<WorkspaceTurnServer[]> => {
      refuse('remove');
      if (!rows.some((r: WorkspaceTurnServer): boolean => r.id === id)) throw new Error('no TURN server has that id');
      rows = rows.filter((r: WorkspaceTurnServer): boolean => r.id !== id);
      return answer();
    },
  };
  return api;
}
