# Connection identity, part 1: the map

Part of [connection-identity.md](./connection-identity.md). One section per hop, in the order a
frame travels. Each says which identities are **carried** (in the message), **inferred** (from
state the code happens to hold) or **missing**, and how a mismatch is detected **today**.

Paths under `citadel-workspaces/src/` are written from there; agent paths from
`citadel-internal-service/citadel-internal-service/src/kernel/`; protocol paths from
`citadel-protocol/citadel_proto/src/proto/`. Line references are to the 0.15.35 release branch
and will drift: the function names are the durable reference.

## 1. Call UI and call control (page)

Reliable control is a `P2PCommand { type: 'CallSignal', payload }` on the peer channel
(`types/call-signals.ts`, `lib/call/websocket-call-transport.ts`).

| | |
|---|---|
| Carried | `call_id`; the signal's own data |
| Inferred | sender = the transport's `peer_cid`; recipient = whichever tab the router chose; `selfCid` fixed when the call runtime is built |
| Missing | recipient CID at the call manager (`lib/p2p/message-handler.ts` emits `call:signal` with `peerCid` only); which window or device of the sender spoke; the peer connection the signal rode |
| Detected today | `call_id !== state.callId` is dropped silently (`lib/call/call-signal-handling.ts`). The recipient is checked once, upstream, against an ambient `getCurrentCid()` (`lib/p2p/message-notification-gate.ts`). Heartbeat, keyframe request and link handling do not check that the sender is a participant. |

Two tabs in one browser both ring; the one that answers posts `CALL_TAKEN` on the BroadcastChannel
and the rest stand down (`components/call/use-call-taken-elsewhere.ts`). Windows that share no
BroadcastChannel (another browser, the installed PWA, a phone) have no stand-down, and the caller
is never told which one answered.

## 2. Call transport: media open, send, close (page)

| | |
|---|---|
| Carried | `MediaOpen { request_id, cid, peer_cid, turn? }`, `MediaSend { request_id, cid, peer_cid, track, kind, timestamp, flags, payload, delivery }`, `MediaClose { request_id, cid, peer_cid }` |
| Inferred | the call (`CallManager.openSessions` is a set of peer CIDs); the agent; the window |
| Missing | call id, media generation, peer connection id, owning window in every request and every answer |
| Detected today | An open is matched to its answer by `request_id`. Inbound frames pass `components/call/use-inbound-media.ts` only if `cid` equals the polled current CID and `peer_cid` was admitted by **any** `MediaSessionOpened` for that CID. An unsolicited `MediaSessionClosed` is not handled. `sequence` is ignored. |

## 3. Tab bus (follower tab only)

| | |
|---|---|
| Carried | BroadcastChannel envelope: sender instance id, `targetInstanceId`, `requestId`. `MEDIA_FRAME_OUT` payload: `cid`, `peerCid`, the frame |
| Inferred | that the follower holds `cid`; that the receiver is still the leader |
| Missing | leadership epoch on media messages; the call id |
| Detected today | The leader forwards only if `isLeader` (`lib/multi-instance/media-frame-relay.ts`). Inbound frames are routed by `cid` to every tab holding it (`routing-rules.ts`, `route-by-cid.ts`). `MediaSessionOpened/Failed/Closed` route by `request_id` and fall back to `cid` when the pending entry is gone, which is the case after a leader change. |

On a leader change the new leader claims the session; `SESSION_CLAIMED { cid }` makes every call
on that CID reopen its media (`components/call/use-media-follows-the-connection.ts`). The event
names the CID only, not the connection that claimed it.

## 4. WASM client

| | |
|---|---|
| Carried | the request as built in hop 2 |
| Inferred | the socket: `send_media_frame` pushes into one global sink for whatever connection exists |
| Missing | the localhost connection the frame was meant for. `CONNECTION_GENERATION` exists in Rust and is not visible to the page |
| Detected today | nothing. A frame built before a reconnect is sent on the connection made after it. |

## 5. Localhost connection (window) and agent instance

| | |
|---|---|
| Carried | the agent greets with `ServiceConnectionAccepted { request_id = window Uuid, agent_ilm, … }` |
| Inferred | every request on the socket is from that window |
| Missing | an agent instance id: two agents (installed and in-page), or one agent before and after a restart, greet identically. The page discards the window Uuid. |
| Detected today | the page keeps `agentMode: 'loopback' \| 'worker'` (`agent-mode.ts`). A session is attached to an ordered set of windows (`session_subscribers.rs`); a window learns its role from `SessionRoleNotification`, which nothing in the call code reads. |

## 6. Media session (agent)

`PeerConnection.media: Option<Box<MediaSession>>`, one per `(cid, peer_cid)`.

| | |
|---|---|
| Carried | `owner: Uuid` (the window that opened it); `media_generation` and `media_pending_owner` on the peer entry |
| Inferred | the peer connection and UDP channel the session sits on (whatever halves it was handed) |
| Missing | call id; the peer connection id it is bound to; the generation in any message to or from the page |
| Detected today | `send_authorised` and `close_authorised` compare the requester's Uuid with the owner and refuse with free text (`requests/media/mod.rs`). `open_may_commit` compares generations across an await. A `MediaOpen` from another window finds `owner != uuid`, tears the session down and rebuilds it for the newcomer (`requests/media/open.rs`, "rebuilding stale session"); the previous owner is not told. Inbound frames go to the owner's lane only (`media/pump.rs`). |

## 7. Peer connection entry and UDP state (agent)

`Connection.peers: HashMap<peer_cid, PeerConnection>`; `PeerConnection.instance` is the SDK's
`connection_id()`; `PeerConnection.udp: UdpState`.

| | |
|---|---|
| Carried | `instance` (the peer connection id), refreshed by `upsert_peer_connection` on every new channel |
| Inferred | that an offer in `UdpState::Pending(Vec<Receiver<UdpChannel>>)` or `Lent { spare }` belongs to the current connection |
| Missing | the connection each offer came from; the connection a restored channel belongs to (`offer_restored_udp(peer_cid, channel)`) |
| Detected today | `first_live` discards a delivered channel whose sender has ended (the live-offer module on the release branch). That is a liveness test, not an identity test: a channel of a connection that lost a crossed dial and has not yet ended passes it. Reports of a connection's end are matched to `instance` (`responses/peer_ended.rs`), so the reliable channel is already protected. |

## 8. Virtual connection (protocol)

| | |
|---|---|
| Carried | `p2p_connection_id: Ticket`, made by the dialler and echoed by the responder; in `Disconnect` and `DisconnectUDP` signals as `DisconnectToken { cid, connection_id }` |
| Inferred | everything else: `active_virtual_connections`, `peer_kem_states` and the crypto accessor are keyed by peer CID alone |
| Missing | the id on `UdpChannel`, `PeerChannelRecvHalf` and `OutboundUdpSender` (held privately in the token) |
| Detected today | a stale disconnect is refused by comparing tickets (`state_container/stale_token.rs`); stream-end cleanup runs only for a matching ticket (`link/p2p/stream_end.rs`). Each connection has its own key exchange, so a datagram of an ended connection fails to decrypt under the next. |

## 9. Route and UDP channel (protocol)

| | |
|---|---|
| Carried | nothing on the wire. A UDP datagram is the plain header (`session_cid`, `target_cid`, key version) and a sealed body. A media fragment is `version, type, track, kind+flags, sequence, timestamp, total_len, frag_index, frag_count` (`citadel_media/src/wire.rs`). |
| Inferred | route = the listener task the datagram arrived on; channel = whatever slot exists for the peer CID at that moment (`state_container/channels.rs`) |
| Missing | connection id, route id, channel generation and call in every datagram |
| Detected today | `swap_route` checks `slot.route_id == from` before it moves a route and ends the left route's channel only after the move (on the release branch). The UDP loader takes the offer sender by peer CID (`misc/udp_session_loader.rs`), so a loader started for a route that lost a tiebreak can still fulfil the current connection's offer. A datagram that arrives on the old route after a swap decrypts and is delivered into the new channel. |

## 10. Relays

| Relay | Flow is identified by | Two sessions of one account |
|---|---|---|
| TURN | allocation + peer address permission; the payload is the peers' own encrypted connection | not visible to the relay |
| Peer (volunteer) relay | `TunnelEnd { peer: cid, tid }`, opened with a 32-byte nonce | legs are tracked by peer CID; a leg re-dialled without leaving the direct state keeps its tunnels |
| Server relay (and the hosted relay, which runs the same code) | `SessionKey { cid, device }` at each end; `ForgedRoute { carries: Connection(Ticket) }` records which peer connection a route carries | **one route per peer CID**: `forge_route` updates a live entry in place, so a second device's accepted dial repoints the first device's route |
| WebTransport edge | one session to one upstream socket | holds no CIDs |

Media is refused on a server-relayed path today (`requests/media/path_gate.rs`), so the server
relay row affects call control and messages, and media only once that gate is lifted.

## 11. Far agent and far page

The same hops mirrored. Two things are specific to the receiving side:

- The pump stamps `MediaFrameNotification { cid, peer_cid, … }` from the session it was started
  for, and pushes to the owner window's lane. It carries no generation, so the page cannot tell a
  frame of a session it closed from one of the session it holds.
- A sender whose sequences restart is detected (`media/sender_restart.rs`) and the jitter buffer
  re-locks. That is how a new call on an old channel is survived today; nothing rejects the old
  call's late fragments.

## Summary: where each identity is present

`C` carried, `i` inferred, `–` absent.

| Hop | CID | device | peer CID | peer conn | route | UDP ch. | media gen. | call | window | tab | agent |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 call control | i | – | i | – | – | – | – | C | – | i | – |
| 2 transport | C | – | C | – | – | – | – | i | – | i | i |
| 3 tab bus | C | – | C | – | – | – | – | – | – | C | – |
| 4 WASM client | C | – | C | – | – | – | – | – | i | – | i |
| 5 window | C | – | C | – | – | – | – | – | i | – | – |
| 6 media session | C | – | C | i | – | i | i | – | C | – | – |
| 7 peer entry | C | C | C | C | – | i | – | – | – | – | – |
| 8 virtual conn. | C | C | C | C | i | i | – | – | – | – | – |
| 9 route / UDP | C | – | C | i | i | i | – | – | – | – | – |
| 10 relay | varies | server only | varies | server only | – | – | – | – | – | – | – |

The peer connection id stops at hop 7. Everything a call does above it (which session, which
window, which page) and below it (which channel, which route) is decided without it.
