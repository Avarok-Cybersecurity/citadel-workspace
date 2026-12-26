/**
 * Relay (TURN) types. The wire shapes are the generated ones: `IceServer` and the
 * `IceServers` variant of `WorkspaceProtocolResponse` (citadel-workspace-types), and
 * `PeerTurnConfig`, `TurnPolicy` and `P2pPathReport` (the agent's typescript-client).
 *
 * `parseIceServersAnswer` and `parsePeerPathReport` are the only readers of
 * these shapes off the wire; a sample of each is pinned in
 * lib/ice-servers/__tests__.
 */
import type { PeerPathChangedNotification, WorkspaceProtocolResponse } from 'citadel-workspace-client-ts';

/** `WorkspaceProtocolResponse::IceServers`; `expires_at` is unix seconds. */
export type IceServersGrant = Extract<WorkspaceProtocolResponse, { IceServers: unknown }>['IceServers'];

/**
 * A path report as the agent sends it; `upgrading` means a background upgrade may still move it off a relay.
 * A change also says, when known, which relay carries a TURN path, whether both peers relay, and the
 * path's smoothed round trip, and which workspace member volunteers a peer_relay path (by CID);
 * a PeerConnectSuccess and an older agent say none of it.
 */
export type PeerPathReport = Pick<PeerPathChangedNotification, 'path' | 'upgrading' | 'relayed_both' | 'relay' | 'rtt_ms' | 'via'>;

/** The workspace server's answer to `GetIceServers`, narrowed. */
export type IceServersAnswer =
  | { kind: 'granted'; grant: IceServersGrant }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'refused'; message: string };
