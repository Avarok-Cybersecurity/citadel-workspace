# Several devices of one account signed in at once

Status: approved 2026-12-04, as patch 0.12.11 (0.12.10 is master's `LINK_JOURNAL_SINCE`) with the floor kept at 0.12.9 and P2P fan-out to every device. It lifts the first "Known limits" entry of
[DEVICE-IDENTITY.md](DEVICE-IDENTITY.md). Today a second device is refused with
`SESSION_ALREADY_CONNECTED` unless it forces the login, which ends the first device's session.
Code references are to SDK `feat/mobile-devices` `8d695171`, ILM `addc6c3`, agent `dd996a71`,
and, for the R3 mailbox, parent `b8922175` and agent `8b5f011`/`4b176b2` (`feat/r3-mailbox`).

## Why one session per account today

Four things in the SDK assume one session per CID.

1. **The session map.** `HdpSessionManagerInner::sessions` is a `HashMap<u64, (Sender<()>,
   CitadelSession)>` (SDK `citadel_proto`, `session_manager.rs`). All 21 reads and writes of it
   are in that file. They are in admission (`can_proceed_with_new_incoming_connection`,
   `displace_session_for_authenticated_login`, `upgrade_connection`), routing
   (`send_signal_to_peer`, `send_signal_to_peer_direct`, `route_packet_to`, `route_signal_primary`,
   `route_signal_response_primary`, `dispatch_peer_command`), presence (`check_online_status`,
   `connected`), and teardown (`initiate_disconnect`, `clear_session`, `stop_and_forget`,
   `end_route_back`).
2. **Shared session crypto.** This is the crux. The CNAC holds one `crypto_session_state:
   PeerSessionCrypto` (`citadel_user`, `client_account.rs`), and that type shares its toolset
   behind an `Arc<RwLock<Toolset>>` (`citadel_crypt`, `endpoint_crypto_container.rs`).
   - `admit_authenticated_login` (`connect_packet.rs`) calls
     `cnac.on_session_init(Toolset::from((bundle, generated_ratchet)))`, which runs
     `replace_toolset_and_reset`.
   - `init_new_c2s_virtual_connection` (`channels.rs:147`) then clones that
     shared crypto into the C2S channel.
   - So a second login would reset the ratchet under the first device's live session. This is
     why `displace_session_for_authenticated_login` refuses it.
3. **Admission precedes the device.** `preconnect_packet.rs` calls
   `can_proceed_with_new_incoming_connection(cid, true)` before `validate_syn` trial-opens the
   SYN under each `syn_bundles` entry and yields the device (`SynValidationResult`).
4. **Per-CID side state:** `provisional_cid_reservations`, `ResumeTokens`, `EndedSessions`,
   `reattach_holds`, and the peer layer's `admitted` incarnations (`peer_layer.rs`, `is_current`).

The agent is not the problem: one agent is one device, so its CID-keyed `server_connection_map`
and `SessionAlreadyActive` (`requests/connect.rs`) stay as they are.

## Session identity: (cid, device)

- A session is named by `SessionKey { cid: u64, device: DeviceId }`, where `DeviceId` is
  `citadel_user::device_cert::DeviceId = [u8; 16]`.
- The device is what `validate_syn` returns.
  - For an enrolled account it is the device whose bundle opened the SYN.
  - For a never-enrolled account (`DeviceRoster::devices == None`) it is `None`. The server reads
    `None` as `FIRST_DEVICE`, which is a new constant, `[0u8; 16]`, in `device_cert.rs`.
- Why fixed: `DeviceRoster::issue` today names device #1 with the client's `issuer` id, but the
  issuing session was admitted as `FIRST_DEVICE` and its key must not change while live. So
  `issue` refuses any other `issuer.0` while `devices` is `None`
  (`DeviceManagementExt::issue_device_enrolment` sends it), and requests naming `FIRST_DEVICE` get
  `DeviceEnrolmentRefused`. After a recovery `clear_devices` makes the one bundle `FIRST_DEVICE`.
- Nothing has shipped on `feat/mobile-devices`, so there is no stored device #1 id to migrate.
- `ConnectSuccess` (`node_result.rs`) gains `device: DeviceId` on the server side, so the server
  app learns which device each C2S channel belongs to.

### SDK changes

- **Session map.** `sessions: HashMap<u64, DeviceSessions>`, where `DeviceSessions` is a small map
  from `DeviceId` to the session. It is bounded by `MAX_DEVICES = 16`. A client node holds one
  device per CID, so its call sites read the single entry through a helper. Every function above
  takes a `DeviceTarget`, either `One(SessionKey)` or `AllOf(cid)`. Routing makes the choice
  explicitly, with no implicit default (see "Routing").
- **Per-session crypto.** The admitted session owns its `PeerSessionCrypto`, built from
  `Toolset::from((bundle, generated_ratchet))`. This replaces `on_session_init` on the server
  path.
  `channels.rs:147` takes it from the session, not `cnac.get_session_crypto()`; the at-exit
  refresh (`session_manager.rs` ~1014) refreshes it. The client path (`validate_syn_ack`) is
  unchanged.
- **Admission** moves after `validate_syn`; reservation and `CidAdmission` are per `SessionKey`. A
  SYN that fails validation reserves nothing, so only an authenticated SYN learns "busy" (as now).
- **Side state.** `ResumeTokens`, `EndedSessions`, `reattach_holds` and the peer layer's
  `admitted` incarnations are keyed by `SessionKey`. A resume token then resumes only the device
  it was issued to.

## SESSION_ALREADY_CONNECTED, per device

`displace_session_for_authenticated_login(key, force_login, presented)` applies today's rules
(`session_resume::displacement`) to one key:

| Situation | Result |
|---|---|
| Same (cid, device) already live, no force, no valid resume token | `SESSION_ALREADY_CONNECTED` (unchanged) |
| Same (cid, device), forced or valid resume token | old session of that device is displaced (unchanged) |
| Another device of the same cid is live | **admitted alongside**; nothing is displaced |

## Routing

### C2S

C2S traffic needs no target. Each session answers on its own `to_primary_stream` with its own
crypto. Server-originated pushes choose explicitly:

- About one session → its key: `SignalReceived`, `SignalError`, `GetRegisteredPeers` /
  `GetMutuals` and device-management replies. `TrackedPosting` records the origin `SessionKey`
  for `route_signal_response_primary`.
- Pushes about the account go to `AllOf(cid)`. These are `SignInManagement`, `DevicesRevoked`
  follow-ups, and group broadcasts (`deliver_group_broadcast_signal_to`, `deliver_positioned`).

### P2P

A P2P channel joins two **devices**. The agent, the connector and the UI keep one P2P channel per
peer *account* (agent `conn.peers[peer_cid]`; ILM `PeerId = u64`). Re-keying those to a device
pair would reach into the UI, so this design keeps them as they are. The peer's other devices are
reached through the R3 mailbox, which is already per device.

| Signal | Recipient devices | When |
|---|---|---|
| `PostRegister`, `Deregister`, `DeregistrationSuccess` | `AllOf(target)` live; else the peer mailbox | at once; mailed ones at the next login of **any** device, consumed on its `SUCCESS_ACK` (`mailbox.rs` `take`/`acknowledge`, unchanged). Registration state lives on the server, so the other devices see it through `GetRegisteredPeers` |
| `PostConnect` (request) | `AllOf(target)` live, never mailed (unchanged) | it rings every device. The **first** accept binds the pair. The other devices get `PostConnect` with `invitee_response = Err(Some("answered on another device"))` |
| `PostConnect` (late accept) | the accepting device | refused with `SignalError`: the posting was consumed |
| `Kex`, `WebRtcSignaling`, `Disconnect`, `DisconnectUDP`, `PostFileUploadRequest`, `AcceptFileUploadRequest`, server-relayed P2P packets (`route_packet_to`) | the bound device | through the pair binding (below) |

**Pair binding.** The peer layer records `PairRoute { (a_cid, a_dev) ↔ (b_cid, b_dev) }` when a
`PostConnect` is accepted.
- It is removed on `Disconnect`, and in `clear_session` of either key.
- `route_packet_to(target_cid, …)` and `send_signal_to_peer(target_cid, …)` find the target
  device from the sender's key.
- The kex relay (`kex_revocations.rs`) is unchanged. It still attaches the sender
  account's newest published list. Each kex stage also already names its device
  (`kex_auth.rs`, `KexAuth.device`).
- A device whose bound channel ends can dial again, and the next ring may bind another device.

**Every device gets every message.** The channel reaches one device; delivery reaches all. A
P2P message is sent through R3's `Messenger::send` (`citadel-multipath`, `messenger/send.rs`,
"fan out to every device of the recipient"), which makes one copy per device of
`MailboxHost::devices(cid)`, all under one `MessageId`:
- the bound device: `Route::Direct` over the P2P channel (`ChannelLink`);
- every other online device: `Route::Forward` through the server (`Router::forward`);
- every offline device: `Outcome::Stored`, a mailbox deposit taken at its next sign-in.

No device misses it: each copy is retried by the outbox until that device acks
(`Event::Delivered` per device). None gets it twice: `inbox.rs` dedupes per sender device by
`seq` within a process, and across a restart the `MessageId` makes the caller's store idempotent.

### R3 mailbox

R3's `citadel_multipath::DeviceId` is `{ cid: Cid, device: [u8; 16] }` (CBOR `n(1)`, 16 bytes) in
envelope headers, `Op::Forward` / `Op::Deposit` `to`, `Answer::Devices` and `Expired` receipts;
R3 was unreleased, so no version bump. The tenant DO SQL keys `mailbox_device` and
`mailbox_item` by a `device BLOB`, the native KV by the device in hex. `KernelMailbox::open`
takes `session_device(cid, ConnectSuccess::device)`, so two devices of one account hold two
`Sessions::live` entries. `MailboxHost::devices(cid)` lists each enrolled device with its
published mailbox key, accepted only through the key check (`kernel::mailbox::verifier`), and
the directory answer carries the account's published revocation list.

## ILM queues per device

- Each device runs its own agent and ILM, stored in that agent's `LocalDB`
  (`citadel-internal-service-connector/src/messenger/backend.rs`), so queues are already per device.
- **The hole is inbound dedup.** The tracker's frontiers (ILM `message_tracker.rs`) are keyed by
  `PeerId = u64` (connector `messenger/mod.rs`), but each sender device seeds its ids from its
  own clock (`initial_message_id`). When Bob's channel to Alice moves from her device A1 to A2,
  A2's lower ids fall under A1's frontier; `safe_to_ack` calls them duplicates: acked, never
  delivered (the loss `initial_message_id` describes for a re-installed device).
- **Fix.** The connector's `PeerId` becomes `PeerAddress { cid, device }`. It serializes as the
  cid alone, so the ILM wire is unchanged for 0.12.x agents; the receiving connector sets the
  device from the channel (`KexAuth.device`, else `FIRST_DEVICE`) before ILM sees the message.
  LocalDB row keys gain the device; older rows read as `FIRST_DEVICE`. The ILM crate is generic
  over `PeerId`: tests only.

## Revocation ends exactly that device's session

- `PublishRevocations` (`pq_sign_in/devices.rs`) returns `removed` and emits `DevicesRevoked`;
  it will also call a new `session_manager.end_devices(cid, &removed)`, which stops each
  `SessionKey { cid, d }` (told why, if gated in) and drops its resume token, reattach hold and
  pair bindings. Other devices' sessions are untouched; `syn_candidates` already refuses
  re-sign-in.
- The kernel's `DevicesRevoked` handler calls `MailboxHost::revoke(dev)` for each device, and
  also cleans up that device's push subscriptions, which `revoke` does not touch.
  `revoke` (Native, tenant DO, Stored; over `MailboxCore::revoke`, agent `4b176b2`) frees the
  box's quota and refuses later deposits with `UnknownDevice`.
- A recovery (`clear_devices`) ends every session but the recovering one (`FIRST_DEVICE`), and
  every sign-in under way. The published identity goes with the devices; the recovered device's
  first publish fixes the next one.

## Kernel (parent) per-CID state

`ConnectedAccounts::attribute` (`kernel/cid_attribution.rs`) keeps one generation per CID, so the
second device's disconnect would erase the first's attribution: it becomes a count per CID. The
rest at `async_kernel.rs` ~2100 (broadcast subscription, rate limiter) is per channel already.

## Wire compatibility and the version bump

- **No wire change.** No header, `PeerSignal` or `PeerResponse` changes: the server finds the
  device from the session a packet arrived on, and "answered on another device" is the existing
  `PeerResponse::Err(Some(..))`. `ConnectSuccess::device` is local; R3 frames are unreleased.
- **Version.** `PATCH_VERSION` 10 → 11, with `MULTI_DEVICE_SESSIONS_SINCE = (0, 12, 11)`: 0.12.10
  shipped first, as the C2S journal (`LINK_JOURNAL_SINCE`). A patch, not a minor: a deployed 0.12.9 node's own gate refuses any other minor, at the client's
  SYN_ACK and at P2P Kex, so 0.13 would cut every installed client off whatever the server
  admits. `OLDEST_PEER_PROTOCOL_VERSION` is pinned to `(0, 12, 9)`.
- **0.12.9 and 0.12.10 clients coexist.** Such a client presents no device: its SYN opens under
  device #1's bundle, so it is admitted as `(cid, FIRST_DEVICE)` with its own crypto, beside any
  0.12.11 device, and behaves as today. It cannot enrol or sign in as another device.
- **What the gate guards.** The "answered on another device" notice goes only to sessions whose
  node announced 0.12.11 or later (`adjacent_protocol_version`); an older session's ring ends as
  before. A revoked device's session is stopped at every version (no wire change); it learns
  why when its next SYN no longer opens.

## Test plan (each with a negative control)

**SDK** (`cargo nextest`, localhost)
- Admission table: same device refused, other admitted, forced displaces only its own.
  Control: key the map by CID again; "other admitted" fails.
- Per-session crypto, directly: A and B of one account signed in at once both `rekey()`
  repeatedly and keep exchanging C2S traffic. Control: restore the shared
  `cnac.get_session_crypto().clone()` at `channels.rs`; A fails after B's login.
- 0.12.9 coexistence: device 1 signs in naming no device (the 0.12.9 shape) beside device 2;
  both rekey concurrently and keep answering. The notice gate: 0.12.9 and 0.12.10 below, 0.12.11 at.
  Control: `MULTI_DEVICE_SESSIONS_SINCE` at the floor fails it.
- `issue` refuses a non-`FIRST_DEVICE` issuer while `devices` is `None`.
- Integration: two devices connect at once; a `PostConnect` rings both, first accept binds, the
  other gets the decline; a relayed packet reaches only the bound device; revoking B ends B
  within a timeout while A keeps C2S and P2P. Control: skip `end_devices`; B stays up.

**ILM** (`cargo test`)
- First a failing test reproducing the bug: one CID, two devices, the second with a lower seed,
  under `PeerId = u64`, loses messages as duplicates. Then under `PeerAddress` every message is
  delivered exactly once; that reproduction is the control.

**Agent** (`cargo test` / nextest)
- `PeerAddress` row keys round-trip, and legacy rows read as `FIRST_DEVICE`.
- An agent-level test runs two agents signed in as one account at once. Both survive, and
  `SessionAlreadyActive` stays within each agent.
- E2E (agent `tests/`, real server, R3 style): Bob's B1 and B2 signed in at once; Alice sends N
  P2P messages; B1 (bound) gets each over `Direct`, B2 over `Forward`, each exactly once (counted
  per `MessageId`), including after the channel drops mid-run; a deposit reaches both; B1 revokes
  B2, B2 ends, B1 keeps messaging. Controls: one session per CID again (B2's sign-in ends B1);
  fan-out limited to the bound device (B2 receives nothing).

**Parent** (kernel unit tests)
- Two devices, two boxes: a deposit for each offline device, a live forward to each online one.
  The `ConnectedAccounts` refcount keeps the first device attributed when the second leaves.
  Control: the generation-only guard, and the first device loses it.
- `mailbox_key_check`: only a key certified under the account's published identity, for the
  publishing device and not revoked, is accepted. Control: `verify` returns `Ok`.
- `the_directory_serves_the_published_revocations`: the parent proves its own contract, that the
  directory carries a revocation list which verifies under the account's identity. Control:
  `revocations` returns `None`. That a sender drops a revoked device the server still lists is
  proven by the agent E2E `an_agent_messenger_reaches_every_device` (agent `ebc731f`), not here.
- `a_real_mailbox_key_fits_the_provisioned_cap` reads kernel.toml and provisioning.mjs; a real
  certified ML-KEM-768 key (9819 bytes) is accepted under both. Control: 8192 in either.

## Order of work

1. SDK, 2. ILM, 3. agent (`PeerAddress`, pins, the E2E), 4. parent (device-keyed mailboxes,
   refcount, the key check): done; the sections above describe each.
5. Follow-up: `session_repath` (R1 link healing) is per-cid, not yet per-device. A server holding
   several devices of one cid answers `Ok(false)`, so their links sign in afresh, unhealed.
