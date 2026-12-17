/**
 * The port Settings → Network talks to for the workspace's own TURN servers, in the generated
 * wire types (WorkspaceTurnServer, WorkspaceTurnServerDraft; TurnTestResponse from the agent).
 * Credentials travel only INTO the port, inside a draft; nothing the port returns carries one.
 */
import type { WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import type { TurnTestRefusal, TurnTestResponse } from 'citadel-internal-service-wasm-client';

/** The regions the form offers; the server takes any 1-40 character name. */
export const TURN_REGIONS: readonly string[] = ['EU-West', 'EU-Central', 'US-East', 'US-West', 'APAC', 'Other'];

/** What Test connection comes back with: the agent's per-URL report, or why it would not test. */
export type TurnTestOutcome = { kind: 'report'; report: TurnTestResponse } | { kind: 'refused'; refusal: TurnTestRefusal };

/**
 * Every change answers with the whole list as the server now holds it; a refusal rejects with
 * the server's reason.
 */
export interface TurnServersApi {
  list(): Promise<WorkspaceTurnServer[]>;
  add(draft: WorkspaceTurnServerDraft): Promise<WorkspaceTurnServer[]>;
  /** A draft whose `credentials` is null keeps the stored ones. */
  update(id: string, draft: WorkspaceTurnServerDraft): Promise<WorkspaceTurnServer[]>;
  remove(id: string): Promise<WorkspaceTurnServer[]>;
  /**
   * Test connection on a saved server, enabled or not: this device's agent fetches its
   * credentials from the workspace server and allocates on each URL. The agent's report or its
   * refusal resolves; only no answer at all rejects.
   */
  test(id: string): Promise<TurnTestOutcome>;
}
