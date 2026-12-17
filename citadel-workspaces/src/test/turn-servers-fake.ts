/**
 * An in-memory TurnServersApi. It stands at the port boundary the section is written against (the
 * workspace server's TURN requests, lib/turn-servers/turn-servers-wire.ts), not in place of any
 * production code: every component, hook, rule and toast under test is the shipped one. It records
 * what it was sent so a test can check credentials went in and never came back out.
 */
import type { TurnServerInput, TurnServersApi, TurnServerView, TurnTestResult, TurnTestTarget } from '@/lib/turn-servers/types';

export type RefusableCall = 'list' | 'create' | 'setEnabled' | 'remove';

export interface FakeTurnServers extends TurnServersApi {
  created: TurnServerInput[];
  tested: TurnTestTarget[];
  /** The next call of this name is refused with this message; null lets it through. */
  refuseNext: { [K in RefusableCall]: string | null };
  testAnswer: TurnTestResult;
}

export const OFFICE_TURN: TurnServerView = {
  id: 'office', label: 'Office TURN', urls: ['turns:turn.example.org:5349?transport=tcp', 'turn:turn.example.org:3478?transport=udp'],
  region: 'EU-West', credentialKind: 'secret', priority: 'before', enabled: true,
  lastTest: { result: { ok: true, allocateMs: 38, transports: ['UDP', 'TLS'] }, testedAtMs: 0 },
};

export function fakeTurnServers(initial: readonly TurnServerView[]): FakeTurnServers {
  let rows: TurnServerView[] = [...initial];
  const refuse = (api: FakeTurnServers, name: RefusableCall): void => {
    const message: string | null = api.refuseNext[name];
    if (message === null) return;
    api.refuseNext[name] = null;
    throw new Error(message);
  };
  const api: FakeTurnServers = {
    created: [], tested: [], refuseNext: { list: null, create: null, setEnabled: null, remove: null }, testAnswer: { ok: true, allocateMs: 42, transports: ['UDP', 'TLS'] },
    list: async (): Promise<TurnServerView[]> => { refuse(api, 'list'); return [...rows]; },
    create: async (input: TurnServerInput): Promise<TurnServerView> => {
      refuse(api, 'create');
      api.created.push(input);
      const row: TurnServerView = {
        id: `t${rows.length + 1}`, label: input.label, urls: input.urls, region: input.region,
        credentialKind: input.credentials.kind, priority: input.priority, enabled: input.enabled, lastTest: null,
      };
      rows = [...rows, row];
      return row;
    },
    setEnabled: async (id: string, enabled: boolean): Promise<TurnServerView> => {
      refuse(api, 'setEnabled');
      rows = rows.map((r: TurnServerView): TurnServerView => (r.id === id ? { ...r, enabled } : r));
      const row: TurnServerView | undefined = rows.find((r: TurnServerView): boolean => r.id === id);
      if (row === undefined) throw new Error(`no server ${id}`);
      return row;
    },
    remove: async (id: string): Promise<void> => {
      refuse(api, 'remove');
      rows = rows.filter((r: TurnServerView): boolean => r.id !== id);
    },
    test: async (target: TurnTestTarget): Promise<TurnTestResult> => {
      api.tested.push(target);
      return api.testAnswer;
    },
  };
  return api;
}
