/**
 * A workspace's own TURN servers, as Settings → Network shows and edits them, and the port the
 * section talks to. Credentials travel only INTO the port (a create or a test of a draft); no
 * view the port returns carries one, so nothing on screen can show a saved credential again.
 */

export type CredentialKind = 'static' | 'secret';
/** Where the workspace's servers sit beside Citadel's relays. */
export type TurnPriority = 'before' | 'after' | 'only';

export const TURN_REGIONS: readonly string[] = ['EU-West', 'EU-Central', 'US-East', 'US-West', 'APAC', 'Other'];

/** The outcome of a real TURN Allocate made from this admin's own agent. */
export type TurnTestResult =
  | { ok: true; allocateMs: number; transports: readonly string[] }
  | { ok: false; reason: string };

export interface TurnLastTest {
  result: TurnTestResult;
  /** Unix ms. */
  testedAtMs: number;
}

export interface TurnServerView {
  id: string;
  label: string;
  urls: readonly string[];
  region: string;
  credentialKind: CredentialKind;
  priority: TurnPriority;
  enabled: boolean;
  lastTest: TurnLastTest | null;
}

export type TurnCredentials =
  | { kind: 'static'; username: string; password: string }
  | { kind: 'secret'; sharedSecret: string; ttlSeconds: number };

/** A server as the admin entered it, validated: what `create` and a draft's `test` send. */
export interface TurnServerInput {
  label: string;
  region: string;
  urls: readonly string[];
  credentials: TurnCredentials;
  priority: TurnPriority;
  enabled: boolean;
}

export type TurnTestTarget = { kind: 'draft'; input: TurnServerInput } | { kind: 'saved'; id: string };

export interface TurnServersApi {
  list(): Promise<TurnServerView[]>;
  create(input: TurnServerInput): Promise<TurnServerView>;
  setEnabled(id: string, enabled: boolean): Promise<TurnServerView>;
  remove(id: string): Promise<void>;
  test(target: TurnTestTarget): Promise<TurnTestResult>;
}
