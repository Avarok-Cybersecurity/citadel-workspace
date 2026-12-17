/**
 * The port Settings → Network talks to for the workspace's own TURN servers, in the generated
 * wire types (WorkspaceTurnServer, WorkspaceTurnServerDraft). Credentials travel only INTO the
 * port, inside a draft; no server the port returns carries one.
 */
import type { WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';

/** The regions the form offers; the server takes any 1-40 character name. */
export const TURN_REGIONS: readonly string[] = ['EU-West', 'EU-Central', 'US-East', 'US-West', 'APAC', 'Other'];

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
   * Test connection. The kernel answers TestRelay only to the admin's agent, which makes the
   * Allocate; no agent request for it exists yet, so nothing can test and this is null. The
   * agent request, when it lands, fills this one member.
   */
  readonly test: null;
}
