# Connection identity, part 2: the invariants

Part of [connection-identity.md](./connection-identity.md). Each rule names its hop (part 1), the
invariant, and how it is held, in this order of preference:

1. **By construction**: the wrong value cannot be passed, or the choice does not exist.
2. **Refused**: a mismatch is rejected with a typed reason, logged and counted.
3. **Healed**: the mismatch is repaired through the one function that owns the transition, a
   bounded number of times, and the outcome is visible.

Rules are named `P` (page), `A` (agent), `S` (protocol and relays).

## The binding

One value ties the layers together. A **media binding** is what a media session is attached to:

```
MediaBinding { peer_connection: String, generation: u64 }
```

`peer_connection` is the peer connection id (the SDK's `connection_id()`, written as hex: it is a
`u128`, compared for equality and never computed with). `generation` is the agent's
`media_generation` for that peer at the moment the session was installed. The agent returns it in
`MediaSessionOpened.binding`; the page keeps it per peer for the life of that session.

`peer_connection` is the same at both ends, so two pages can compare it over call control.
`generation` is local to one agent and orders that agent's sessions with one peer.

## Agent

### A1. An open takes the current connection's channel, by id (hop 7)

**Invariant.** A media session is started only on a UDP channel offered by the peer connection
that is `peer.instance` when the open commits.

- *By construction.* An offer is stored as `TaggedOffer { connection, rx }`; `UdpState` holds
  `Offers<T>` and there is no way to add an untagged one (`kernel/media/tagged_offer.rs`). The
  open asks for `first_usable_of(peer.instance, ..)`, which races only that connection's. The
  race over the whole set is gone.
- *Refused.* An offer whose connection is not `peer.instance` when a new connection arrives is
  dropped at that point, counted and logged. An open whose connection was replaced while it
  waited installs nothing and answers `PathPending`, so the window asks again on the new one. A delivered channel of the current
  connection that has ended is still discarded by `ended()`: identity first, liveness second.
- *Healed.* With no usable offer of the current connection, the open answers as a link with no
  channel does today (`redial.rs`): one re-dial per call.
- *Crossed dial.* Two connections can exist for a moment; the protocol keeps the first to create
  its virtual connection and refuses the other, and `peer.instance` follows the channel the agent
  is handed last. Both ends converge on the surviving ticket; A2 catches the window where they
  have not.

### A2. A session says what it is bound to (hop 6)

**Invariant.** Every installed session has a `MediaBinding`, returned to the page in
`MediaSessionOpened` and repeated in `MediaSessionClosed`.

- *By construction.* `start_session` takes the binding as an argument; there is no other
  constructor of a session.
- *Refused.* A re-open confirms a session only if its binding is on `peer.instance`; one that
  is not is rebuilt. A channel restored after a route change carries the connection of the
  channel it was restored on, and is refused for a peer reached by another.

### A3. A session belongs to one window, and moves only when asked (hops 5, 6)

**Invariant.** Frames of a session are accepted from, and delivered to, exactly one window. The
owner changes only by an open that says `take_over: true`, or when the owner's connection is gone.

- *By construction.* `MediaOpen` gains `take_over: bool` (default `false`) and
  `call_id: Option<String>`. One function, `ownership::on_open(held, requester, take_over)`,
  returns `Install | Confirm | Rebuild | Move | Refuse`; send and close ask the same file.
- *Refused.* An open, send or close from another window while the owner is alive answers
  `MediaSessionFailed { refusal: OwnedByAnotherWindow }`. A page counts it and does **not** reopen
  on it (two windows would otherwise take the session from each other in turn).
- *Healed.* A `Move` tells the previous owner `MediaSessionClosed { reason: MovedToAnotherWindow,
  binding }` before the new owner's `MediaSessionOpened`, so its call ends as "continued in
  another window" rather than going silent. An owner whose connection dropped is replaced by the
  next open from any attached window with no flag: that is today's reconnect path.
- *Which window says `take_over`.* The one in which the person placed or answered the call, and
  a window re-opening after its own agent connection was replaced. A reopen after a refused frame
  or a claimed session does not.

### A4. One function moves a live call's channel (hops 6, 7)

**Invariant.** A live session's channel changes only in `MediaSession::rebind_transport`, called
only from `Connection::offer_restored_udp`. Covered by the CI gate (part 3).

### A5. A frame names the session it is for (hops 2, 6, 11)

*Not in the first release of these rules.* A send carrying a generation changes the WASM
client's frame function, which is called per frame; it goes in with the next change to it.

**Invariant.** `MediaSend` and `MediaClose` carry `generation`; inbound `MediaFrameNotification`
and `MediaGapNotification` carry it too.

- *Refused.* A send or close whose generation is not the installed session's answers
  `refusal: StaleSession` and is counted. The page drops an inbound frame whose generation is not
  the binding it holds for that peer, and counts it.
- *Older end.* A request with no generation is judged by owner alone, as today.

### A6. An agent has an instance id (hop 5)

*Not in the first release of these rules*; it lands with P6, after the fallback lane.

**Invariant.** `ServiceConnectionAccepted` carries `agent_instance: Uuid`, made once when the
kernel starts, and `agent_kind: Installed | InPage`.

- *Healed.* The page compares it on every greeting. A different instance under a live call means
  every binding is void: the call reopens media with `take_over: true`, once per greeting.

### A7. The agent says what it bound (diagnostics)

Every media log line and the per-peer diagnostics carry `peer_connection`, `generation` and the
owner window. Refusals are counted per reason.

## Page

### P1. A control message is acted on only by the call it was addressed to (hop 1)

**Invariant.** `handleSignal(to, from, signal)` acts only if `to === selfCid`, and, for anything
but an invite, `from` is a participant of the call named by `call_id`.

- *By construction.* The `call:signal` event carries `recipientCid`; `handleSignal` requires it.
  CIDs in the call code are a branded type (`Cid`), call ids another (`CallId`), so one cannot be
  passed for the other.
- *Refused.* A signal for another CID, an unknown call or a non-participant is dropped and
  counted by reason (`wrong_recipient`, `unknown_call`, `not_a_participant`).

### P2. One window of an account answers a call (hop 1)

**Invariant.** A call has at most one answering window per account, and every other window of
that account learns which.

- *By construction.* `CallAccept` carries `window: string`, a random value per call runtime; all
  later signals of that call repeat it.
- *Refused.* The caller binds the call to the first accept's `window` and ignores signals of that
  call from any other.
- *Healed.* On a second accept the caller answers `CallEnd { reason: 'answered_elsewhere' }`
  addressed to that `window`; a window that receives it stands down exactly as `CALL_TAKEN` makes
  a tab stand down today. This reaches a phone, which no BroadcastChannel does.

### P3. Only this call's own open admits a peer's frames (hop 2)

**Invariant.** A peer's frames are rendered only after the `MediaSessionOpened` that answers this
tab's own `request_id`, and only while that session's binding is held.

- *By construction.* Admission is taken from the transport's `openMediaSession` result, not from
  watching the socket for any `MediaSessionOpened` with the right CID.
- *Refused.* Frames for a peer with no binding, or (A5) another generation, are dropped and
  counted.
- *Healed.* `MediaSessionClosed { reason: MovedToAnotherWindow }` ends the call in this window
  with that reason. Any other unsolicited close voids the binding and reopens, bounded as refused
  sends are.

### P4. Both ends are on the same connection (hops 2, 11)

**Invariant.** While media flows, both pages hold a binding with the same `peer_connection`.

- *Refused / detected.* `CallHeartbeat` carries the sender's `peer_connection` for that peer. A
  page that hears a value different from its own counts `binding_mismatch`.
- *Healed.* On a mismatch that persists for two heartbeats, both ends reopen media; A1 then puts
  each on `peer.instance`. Bounded to three reopens per call, after which the call says it could
  not agree on a connection instead of staying silent.

### P5. A relayed frame is from a tab that holds the CID (hop 3)

**Invariant.** The leader forwards `MEDIA_FRAME_OUT` only from an instance registered as holding
`cid`, and only if the message's leadership epoch is the current one.

- *Refused.* Otherwise dropped and counted (`relay_refused`).

### P6. A call knows its agent (hops 4, 5)

**Invariant.** A call records the `agent_instance` it opened media on. The hand-over between the
installed and the in-page agent is deferred while a call is live, or performed and followed by
A6's reopen; never performed silently.

### P7. Diagnostics name every identity

The call diagnostics text shows, per peer: call id, peer connection id (last 8 hex), generation,
whether this window owns the session, agent kind and instance (last 4), route kind, and the
counters above.

## Protocol and relays

These are in the route-swap owner's area; this plan states the rule and the smallest change.

| Rule | Invariant | Smallest change |
|---|---|---|
| **S1** | A UDP channel names its peer connection. | `connection_id()` on `UdpChannel`, `PeerChannelRecvHalf` and `OutboundUdpSender`; the value is already in the private disconnect token. Lets A1 tag a restored channel and A2 refuse a foreign one. |
| **S2** | A UDP loader fulfils the offer of the connection its route was built for. | Pass the route's connection id into the loader and compare with `vconn.p2p_connection_id` before taking `udp_channel_sender`; a route that lost its tiebreak starts no loader. |
| **S3** | A fragment names its channel generation. | A media wire version 2 with a 2-byte epoch after `version`, negotiated through the existing `media_wire_version` in `CallInvite`; the receiver drops other epochs. Until then A5 and the sender-restart re-lock bound the damage to one jitter window. |
| **S4** | The server keeps a relay route per `(peer CID, device)`. | Key the route by the far `SessionKey`, or refuse a forge that would repoint a live route whose `carries` ticket differs. |
| **S5** | A route changes only in `swap_route`. | Exists. The CI gate (part 3) holds the agent to the same rule for A4. |

## What already holds

- A report of a connection's end is matched to `peer.instance` before it removes anything.
- A stale disconnect token is refused by ticket.
- Each peer connection has its own keys: a datagram of an ended connection cannot be read under
  the next.
- A close during an open's wait cancels the open (`open_may_commit`).
- A notification that names its recipient in `cid` is routed by `cid`, never by `request_id`
  (`routing-rules.ts`).
