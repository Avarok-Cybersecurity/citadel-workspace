# Several devices of one account signed in at once

Status: design, awaiting OK. It lifts the first "Known limits" entry of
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

The agent is not part of the problem. One agent is one device: its `server_connection_map`
(`kernel/mod.rs`) keyed by CID holds that device's sessions, and its `SessionAlreadyActive`
(`requests/connect.rs`) is about sessions inside that one agent. Both stay as they are.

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
| 16 devices live | cannot happen: the roster holds at most `MAX_DEVICES` bundles |

The agent's own `SessionAlreadyActive` stays as it is (see above).

## Routing

### C2S

C2S traffic needs no target. Each session answers on its own `to_primary_stream` with its own
crypto. Server-originated pushes choose explicitly:

- Pushes about one session go to that session's key. These are `SignalReceived`, `SignalError`,
  replies to `GetRegisteredPeers` / `GetMutuals`, and device-management replies (`pq_sign_in/
  devices.rs`). `TrackedPosting` records the origin `SessionKey`, and
  `route_signal_response_primary` answers to it.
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
| `PostConnect` (request) | `AllOf(target)` live, never mailed (unchanged) | it rings every device. The **first** accept binds the pair. The server then sends the other devices `PostConnect` with `invitee_response = Decline` and the reason "answered on another device" |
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

### R3 mailbox

R3 names a device `citadel_multipath::DeviceId { cid: Cid, slot: u32 }` and always uses slot 0
(R3's `sessions.rs`, `SessionMailbox::open`). Both sides migrate together, as agreed
with the R3 lane:

- **R3 owns the ids.rs change.** The type becomes `DeviceId { cid: Cid, device: [u8; 16] }`, with
  CBOR `n(1)` 16 bytes long. This applies to envelope headers, `Op::Forward` / `Op::Deposit` `to`,
  `Answer::Devices` and `Expired` receipts. R3 is unreleased, so there is no version bump.
- **Row stores.** In the tenant DO SQL (R3's `sql.rs`), the `slot INTEGER` key column of
  `mailbox_device` and `mailbox_item` becomes a `device BLOB`, with no migration. The native KV
  (R3's `kv.rs`) writes the device as hex where it wrote the decimal slot.
- **One seam on our side.** R3 now exposes `kernel::mailbox::session_device(cid)` (it returns
  slot 0), and `KernelMailbox::open(user_id, device)` takes the device. Its one call site,
  `async_kernel.rs` ~2125, will pass `ConnectSuccess::device` instead of
  `session_device(current_cid)`, and `session_device` will be removed. Two devices of one
  account then hold two `Sessions::live` entries.
  - `Router::forward` reaches each device live, and `deposit` holds the message for each offline
    device.
  - `MailboxHost::devices(cid)` lists the enrolled roster (`DeviceRoster::list`) with each
    device's published mailbox key.
- A sender deposits one envelope per recipient device. That is how a message reaches the devices
  its P2P channel does not.

## ILM queues per device

- Each device runs its own agent and ILM, stored in that agent's `LocalDB`
  (`citadel-internal-service-connector/src/messenger/backend.rs`), so queues are already per device.
- **The hole is inbound dedup.** The tracker's frontiers (`last_delivered`, `last_received_from`,
  `has_delivered`; ILM `message_tracker.rs`) are keyed by `PeerId = u64` (connector
  `messenger/mod.rs`). Each sender device seeds its ids from its own clock
  (`initial_message_id`). With two of Alice's devices sending to Bob, the later seed's lower ids
  fall under the earlier device's frontier. `safe_to_ack` then calls them duplicates: they are
  acked and never delivered. This is the same silent loss that `initial_message_id` describes for
  a re-installed device.
- **Fix.** In the connector, `PeerId` becomes `PeerAddress { cid: u64, device: DeviceId }`, which
  is `Copy`, `Ord`, `Display` and serde.
  - Outbound carries the agent's own device (`DeviceSignIn`, or `FIRST_DEVICE`); inbound is keyed
    by the channel's `KexAuth.device`.
  - LocalDB rows written before the change are read as the peer's `FIRST_DEVICE`.
  - The ILM crate is generic over `PeerId`, so it gets tests only, no code change.

## Revocation ends exactly that device's session

- `PublishRevocations` (`pq_sign_in/devices.rs`) already returns `removed` and emits
  `NodeResult::DevicesRevoked`. After the roster update it will also call a new
  `session_manager.end_devices(cid, &removed)`, which:
  - stops each `SessionKey { cid, d }` with a disconnect reason;
  - drops that key's resume token, reattach hold and pair bindings.
- Sessions of the account's other devices are untouched.
- Signing in again is already refused: `syn_candidates` no longer lists the bundle.
- The kernel's `DevicesRevoked` handler calls `MailboxHost::revoke(dev)` for each device, and
  also cleans up that device's push subscriptions, which `revoke` does not touch.
  - `revoke` is implemented for Native, the tenant DO and Stored (parent, still local in R3's
    queue), over `MailboxCore::revoke` (agent `feat/r3-mailbox` `4b176b2`).
  - It frees the box's quota and refuses later deposits with `UnknownDevice`.
- A recovery (`clear_devices`) ends every session but the recovering one (`FIRST_DEVICE`).

## Kernel (parent) per-CID state

`ConnectedAccounts::attribute` (`kernel/cid_attribution.rs`) replaces the attribution per CID and
uses a generation counter. With two devices, the second device's disconnect would erase the first
device's attribution. It becomes a reference count per CID. Other per-connection state at
`async_kernel.rs` ~2100 (broadcast subscription, rate limiter) is per channel already.

## Wire compatibility and the version bump

- **Wire changes:** the `PostConnect` decline reason and pair-bound routing. `ConnectSuccess::
  device` is local; the R3 frames are unreleased.
- No packet header changes. `HdpHeader` keeps `session_cid` / `target_cid`, and the server finds
  the device from the session the packet arrived on.
- **Version bump.** `MINOR_VERSION` 12 becomes 13 (`constants.rs`), described as "13: several
  devices of one account signed in at once". It adds `MULTI_DEVICE_SESSIONS_SINCE = (0, 13, 0)`.
- **0.12.x clients** present no device: their SYN opens under the one bundle (`FIRST_DEVICE`) or
  the bundle that became device #1, so each maps to one key and behaves as today. But
  `OLDEST_PEER_PROTOCOL_VERSION` (`version_gate.rs`) tracks the current version by policy, so a
  0.12.x node is refused by name (`refuse_protocol_version`), as at every release.
- **Decision for the coordinator.** Should we keep that policy, or lower the oldest admitted
  version to 0.12.9 and serve older nodes as `FIRST_DEVICE`? I recommend keeping it: agent and
  server ship in one release (`batch-releases`).

## Test plan (each with a negative control)

**SDK** (`cargo nextest`, localhost)
- Admission table: same device refused, other admitted, forced displaces only its own.
  Control: key the map by CID again; "other admitted" fails.
- Per-session crypto: B's login leaves A's ratchet version unchanged and A's next C2S message
  decrypts. Control: restore `cnac.get_session_crypto().clone()` at `channels.rs`; A fails.
- `issue` refuses a non-`FIRST_DEVICE` issuer while `devices` is `None`.
- Integration: two devices connect at once; a `PostConnect` rings both, first accept binds, the
  other gets the decline; a relayed packet reaches only the bound device; revoking B ends B
  within a timeout while A keeps C2S and P2P. Control: skip `end_devices`; B stays up.

**ILM** (`cargo test`)
- Two sources with one CID and two devices, the second with a lower seed: every message is
  delivered exactly once. Control: a `PeerId` that drops the device loses the lower-seeded
  messages.

**Agent** (`cargo test` / nextest)
- `PeerAddress` row keys round-trip, and legacy rows read as `FIRST_DEVICE`.
- An agent-level test runs two agents signed in as one account at once. Both survive, and
  `SessionAlreadyActive` stays within each agent.

**Parent** (kernel unit tests; the E2E runs in CI, since this lane runs no local integration
suites)
- `SessionMailbox::open` with two devices: a deposit for each offline device and a live forward
  to each online one.
- `ConnectedAccounts` reference count: the second device's disconnect keeps the first device
  attributed. Control: the generation-only guard, and the first device loses it.
- E2E (server + three agents): Alice's A1 and A2 signed in at once; Bob's P2P message reaches
  the bound device on the channel and the other through the mailbox; Bob's deposit reaches both;
  A1 revokes A2, A2's session ends, A1 keeps sending and receiving. Control: one session per CID
  again, and A2's sign-in ends A1.

## Order of work

1. SDK: `SessionKey`, per-session crypto, late admission, routing, pair binding, `end_devices`,
   `ConnectSuccess::device`, the `FIRST_DEVICE` issuer rule, the version bump.
2. ILM: device-qualified `PeerId` tests. 3. Agent: `PeerAddress`, device stamp, pin bump (any
   R3 `ids.rs` work based on `8b5f011`, coordinator told first).
4. Parent: device into `KernelMailbox::open`, `ConnectedAccounts` refcount, E2E, DEVICE-IDENTITY
   "Known limits" update.
