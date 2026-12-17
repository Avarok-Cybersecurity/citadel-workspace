/**
 * The ONE wiring file between Settings → Network and the workspace server's TURN server requests.
 *
 * feat/workspace-turn-servers adds the WorkspaceProtocol CRUD (list, create, enable, delete) and
 * the test-connection request; when its generated bindings land, this builds a TurnServersApi over
 * them (send through the session's workspace request, answer matched by session cid, as
 * lib/ice-servers/workspace-port.ts does) and nothing else in the section changes.
 *
 * Until then it answers null: this workspace's server does not offer custom TURN servers yet, and
 * the section says so instead of offering a form that could not be saved. A server older than
 * that branch will keep answering null for the same reason.
 */
import type { TurnServersApi } from './types';

export function workspaceTurnServersApi(sessionCid: bigint | null): TurnServersApi | null {
  if (sessionCid === null) return null;
  return null;
}
