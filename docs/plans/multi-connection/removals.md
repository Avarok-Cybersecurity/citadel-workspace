# What is deleted

Part of the [0.13 design](README.md). Each mechanism below exists only because one device
holds one session per account, or because the client shares one ratchet.

Line numbers are from the code maps of `eaf43428c` and were not re-checked against the current
master; treat them as pointers and confirm each before deleting. SDK paths are under
`citadel-protocol/citadel_proto/src/proto/` (packet handlers are in its `packet_processor/`
folder, `peer_layer.rs` in `peer/`); agent paths are under
`citadel-internal-service/citadel-internal-service/src/kernel/`; page paths are under
`citadel-workspaces/src/lib/`.

## What the goal named

| Named in the goal | Where it lives | Replacement |
|---|---|---|
| The leader tab | `multi-instance/` (46 non-test files, about 4,500 lines): `channel-leader-election.ts:29-80`, `leadership-epoch.ts:39-73`, `instance-channel.ts:55`; 65 further files read `isLeader` | A socket or SharedWorker port per tab ([stores-and-windows.md](stores-and-windows.md) §6.3). |
| ClaimSession | `requests/connection_management_claim.rs:24-41, 134-156`, `connection_management_claim_sdk.rs:14-88`; 39 UI files | An account with no window is the node's normal state; a window attaches. |
| Orphan sessions | `mod.rs:152` (`orphan_sessions`), `ext.rs:124-160`, `requests/connection_management.rs:80-100, 195-320` | Deleted. An edge with no carrier is Held, then closes. |
| The hand-over lease | `handover/lease.rs:1-113`, `manifest.rs:1-117`, `standby.rs:1-160`, `takeover.rs:1-55`, `hosting.rs:1-26`; `mobile-onboarding/installed-agent-writer.ts:17,85`, `installed-lease.ts`, `lease-recovery.ts` | Two nodes, two edges, two replicas; replica sync merges. |
| The "35 s takeover" | No such constant. The 30 s writer-lease TTL (`mobile-onboarding/in-page-agent.ts:61-63`) plus the 5 s dead-leader timeout (`timeout-constants.ts:121`) | Both deleted. |
| Per-CID route keying (S4) | `state_container/mod.rs:234` (`active_virtual_connections: HashMap<u64, _>`), `state_container/relay_route.rs:37-104` | `HashMap<PairEdgeId, RelayRoute>` ([pair-edges-and-ownership.md](pair-edges-and-ownership.md) §4.6). |

## SDK

| Deleted | Where | Replacement |
|---|---|---|
| `SessionMap::sole`, `AdmissionTarget::Account`, `DeviceTarget::Newest` | `session_map.rs:59-71, 139-146`; 14 call sites in `session_manager.rs` (410, 1421–1733), `session_migrate.rs:98`, `session_repath.rs:37` | `SessionKey` in every request; `EdgeTarget::Replica` for seats. |
| Displacement, `force_login`, `SESSION_ALREADY_CONNECTED`, the Disconnecting wait, the client second-connect refusal | `session_manager.rs:229, 394-499, 513-558, 833-845, 1706-1718`; `session_map.rs:100-107` | The single admission step ([handshake.md](handshake.md)). |
| CNAC `crypto_session_state`, `on_session_init`, `refresh_static_ratchet`, `reset_ara` at SYN | `citadel_user/src/client_account.rs:169, 242-248, 354-360`; `validation.rs:255, 345-349`; `session_manager.rs:1129-1130`; `session.rs:1064-1065` | Session-owned crypto; stateless handshake keys. |
| CID-keyed vconns, relay routes, incarnation guard; `pair_role::follows` computed at use | `state_container/mod.rs:218-292, 441-460`; `relay_route.rs`; `session_manager.rs:1245-1270`; `peer/pair_role.rs:1-16`; `peer_cmd_packet.rs:1167-1174` | `PairEdgeId` routes; the stored `PairRole`. |
| Single primary stream, Control/Bulk FIFO, `group_lane.rs`, `send_credit.rs` (after confirming it is only windowing) | `outbound_primary.rs:1-5`, `outbound_budget.rs:19-22`, `group_lane.rs:1-12`, `send_credit.rs:1-12`; `citadel_wire` `standard/quic.rs:108`, `native_wt_connect.rs:152` | Streams, absolute credit, scheduler, path model. |
| SDK mailbox take/ack, `mail_delivered.rs` | `peer/mailbox.rs:1-18`, `peer_layer.rs:99-106, 287, 293`, `peer/mail_delivered.rs:1-9` | Account log. |
| Per-edge `ResumeToken`, `session_resume_store` replace-all, CID-keyed `ReattachHolds`, rekey claims and parked links | `session_resume.rs:125-158`, `session_resume_store.rs:98-107`, `link/reattach/holds.rs:21-41`, `rekey_and_groups.rs:55-68`, `link/p2p/parked_links.rs:58-62` | Ratchet-derived resume keys; `NodeCredential`. |
| Standalone device-key sign-in (kept only as one-shot `LegacyDeviceKey` for `legacy_resume_window`) | `device-pairing/device-key-sign-in.ts` and its SDK path | Device co-signature on every admission. |
| Separately versioned device roster, replica roster and revocation list | `citadel_user/src/device_roster/`, `device_cert.rs` revocation lists | The account directory. |
| `TRUNCATE_QUIET` | Location not confirmed; search `citadel_crypt` and `proto/` | Two-party truncation. |
| The older-peer branch of every `*_SINCE` gate | `constants_since.rs` (seven gates), `constants.rs:36-43` | Unconditionally true at floor 0.13.0. |
| Stale doc saying session crypto is shared | `connect_packet.rs:700-703` | Rewritten. |

## Agent

| Deleted | Where | Replacement |
|---|---|---|
| `SessionAlreadyActive`, `ReplaceStale` and its 200 ms sleep, `connecting_usernames` | `requests/connect.rs:120-136, 145-283`; `connect_open.rs:24-39`; `mod.rs:163-165`; `credential_fingerprint.rs:12-20` | `Connect` for a held account verifies the local proof and attaches the window; otherwise it opens the edge. |
| `ClaimSession`, orphan adoption, `last_holder`, `orphan_sessions`, `SetConnectionOrphan`, `DisconnectOrphan` | See the first table; `session_subscribers.rs:31-34, 86-89`; `kept_sessions/restore.rs:1-3` | An account with no window is the node's normal state. |
| Primary and secondary roles, `take_over`, `Detached`, `AttachSession`, attach tokens | `session_subscribers.rs:1-16, 46-150`; `session_route.rs:91-113`; `membership.rs:54-166`; `requests/connection_management_attach.rs:1-134`; `attach_tokens.rs:1-46` | `Windows`; `Connect`. |
| `ServerHoldsSession` wait; forced-sign-in takeover of a reconnect | `reconnect/policy.rs:21-72, 162`; `reconnect/takeover.rs:1-196` | Per-edge supervisor; supersede. |
| Handover lease, manifest generations, standby, takeover settle, hosting pause | `handover/*`; `intersession-layer-messaging/src/settle.rs`; `handover/unsent.rs:1-188`, `inbox_kept.rs:1-182` | Two nodes, two edges, two replicas. `handover/side.rs` and `kernel_side.rs` stay only as the pure merge for replica sync. |
| "One ILM per CID" | `ilm/mod.rs:3-8`, `ilm/registry.rs:48-56`, `supervisor/registry.rs:24-27` | One ILM per `(cid, replica)`. |
| `peers: HashMap<u64, PeerConnection>` and the documented overwrite on simultaneous connect | `mod.rs:686, 884-939` | `HashMap<PairEdgeId, PeerConnection>` plus an index. |
| Media owner uuid and generation fence across windows | `mod.rs:775-804`; `requests/media/mod.rs:163-284` | Ownership is `(PairEdgeId, WindowId)`. |
| Session-removal paths 5 and 6; the give-up removal for a version refusal | `requests/connection_management_claim_sdk.rs`, `requests/connect.rs` (`ReplaceStale`), `reconnect/report.rs::fail` | One path, "the SDK reported this edge closed", plus parked accounts. `scripts/check-session-removals-are-documented.mjs` and CLAUDE.md are rewritten in the same commit. |
| Already-dead code | `_server_connection_map` binding (`mod.rs:1111`) | Nothing. |

## Page

| Deleted | Where | Replacement |
|---|---|---|
| Leader election, epochs, twin repair, stale-leader handover, executed-request registry | `multi-instance/channel-leader-election.ts`, `leadership-epoch.ts`, `instance-identity.ts:31-74`, `stale-leader-handover.ts:25,37`, `executed-requests.ts:65-80`, `tab-staleness.ts:80-94`, `version-skew.ts`, `wait-for-socket.ts`; `websocket-service/initialization.ts:88-105` | A socket or SharedWorker port per tab. |
| Follower proxying, media-frame relay, group-hold gate | `websocket-service/send-request.ts:61-80`, `send-to-leader.ts:15-22`, `outbound-queue.ts`, `leader-outbound-handler.ts`, `leader-proxy-handlers.ts`, `media-frame-relay.ts:20, 80-99`, `group-holds.ts:21-80`, `multi-instance/group-hold-gate.ts` | Each window sends its own requests. |
| Inbound routing by cid | `instance-inbound-router.ts`, `routing-rules.ts` (24, 31, 61, 155, 183, 194), `route-by-cid.ts`, `route-by-request-id.ts`, `orphan-buffer.ts:28`, `router-forwarding.ts`, `instance-registry.ts:59-73`, `sessions/notification-ownership.ts`, `sessions/held-arrivals.ts:27`, `sessions/arrival-gate.ts`, the fixture-coverage test | The node writes each frame to its window. |
| State relays, the legacy `citadel-workspace-sync` channel | `agent-socket-state.ts`, `agent-mode-relay.ts`, `notices-heard-relay.ts`, `kept-history-relay.ts`, `claim-relay.ts:9-31`, `p2p-auto-connect-service/follower-snapshot.ts`, `broadcast-channel-service/`, `agent-conversations/capabilities.ts:151-189` | Each window gets every push itself. |
| Claim, takeover, orphan and detached UI | `follower-session-claims.ts`, `components/ui/claim-on-start.ts:97`, `use-auto-claim-session.ts`, `sessions/claim-session.ts:31-85`, `sessions/takeover.ts`, `components/TakeoverSignIn.tsx`, `sessions/detached.ts:32-61`, `sessions/moved-away.ts`, `sessions/ownership-refusal.ts`, `components/useOrphanSessions.ts`, `OrphanSessionIcon.tsx`, `sessions/join-token.ts`, `call/lost-on-takeover.ts`, `call/call-departure.ts:20-36`, `channel-lifecycle.ts:55`, `release-holds.ts:19` | Sign-in or "Open here too" opens a window. |
| Installed-agent lease, mirror, kept-sessions-back, stale-copy guard (its staleness judgement is reused once at migration) | `mobile-onboarding/installed-agent-handover.ts:55-91`, `installed-agent-writer.ts`, `kept-sessions-back.ts`, `hand-kept-sessions-back.ts`, `kept-sessions-wait.ts`, `claim-guard.ts:15`, `held-store.ts:19-24` | `NodeCredential`; each node catches up from the log. |
| Pairing refusal "signed in elsewhere" | `device-pairing/pairing-agent.ts:35`, `agent-ask.ts:13-16` | Deleted. |
| `isLeader` single firing | `calendar/reminder-runner.ts:119,151`, `components/agent-update/use-idle-install.ts:65-80`, auto-connect polling | Web Locks per browser. |
| Shared `activeSessionIndex` at cid 0 | `connection/tab-session.ts:16` | Selection lives in the window. |

## Server and edge

| Deleted | Where | Replacement |
|---|---|---|
| Synthetic peer address per socket | `deploy/tenant-worker/server-wasm/src/lib.rs:224-241` | `CarrierId` (`u64`). |
| Cap charged at WebSocket upgrade | `deploy/tenant-worker/worker.mjs:238-241` | Two carrier pools. |
| One bidi stream per WebTransport session | `deploy/wt-edge/src/edge.rs:127-134`, `pump.rs` | `/wt/13` with per-stream hop credit. `/wt` stays for one release. |
| Kernel device mailbox (one cursor per device, ack deletes) | `kernel/mailbox/sessions.rs:25-101`, `mailbox/sql.rs:14-29` | Account log. |
| `exclude_cid`, `BroadcastAudience::Session(cid)`, lag-only-logged | `kernel/async_kernel.rs:310, 2262, 2286-2288`; `broadcast_scope.rs:24` | [server.md](server.md) §9.2. |
| Whole-tree JSON key | `kernel/transaction/mod.rs:1050-1083` | One row per node. |

## Kept for one release

- The `reload-required` sender on `citadel-instance-channel`.
- **In the 0.13 page:** a 0.12 agent-socket shim (greeting parser, update-status verb, install
  verb), tested against recorded frames from each pinned agent release.
- **In the 0.13 agent:** a minimal 0.12 page-socket answer, namely the greeting plus the
  existing "This page is older than your Citadel agent" notification.
- Read-only readers for the 0.12 IndexedDB databases and the cutover snapshot.
- `craft_halt_legacy`, the one legacy encoder.

Parent `check-*.mjs` gates that name deleted files, the regenerated folded workflows, and the
session-removal and routing check scripts change in the same commit as the deletions. Parent
`preflight.mjs` runs before the mega PR is marked ready.
