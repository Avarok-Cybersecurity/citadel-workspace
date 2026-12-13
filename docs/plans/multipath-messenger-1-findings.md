# MultipathMessenger, part 1: what the code does today

Back to the [index](multipath-messenger.md). Read on 2026-12-02 from `origin/master` 192920b8 and
the SDK at `rev=191a683c` (`SDK:` paths). Anything not confirmed is listed at the end.

## 1.1 When a connection drops

**Detection.**
- The protocol keep-alive is every 15 minutes with a 45-minute timeout
  (`SDK:citadel_proto/src/constants.rs:181,183`). The server learns a client is gone only through
  it, so a vanished phone holds its session for up to about an hour.
- No TCP keepalive is set anywhere. Native WebSocket has ping/pong (`SDK:citadel_proto/src/proto/misc/ws_ping.rs`);
  a browser cannot send pings.
- The client can probe the server (`SDK:citadel_sdk/src/server_probe.rs`). The server never probes clients.
- The agent's supervisor probes every 15 s with a 5 s timeout; two misses end the link, so the
  agent notices a dead path in about 25 s.

**Reconnect, client to server.**
- The SDK has none in the mode we run. A managed `RobustConnectionManager` exists, but every node
  sets `LinkManagerMode::Legacy` (`citadel-workspace-internal-service/src/run.rs:214`,
  `citadel-workspace-server-kernel/src/lib.rs:923,1077`), and its stream swap is unbuilt
  (`SDK:citadel_proto/src/proto/link/mod.rs:15-25`).
- The agent reconnects: first try after 500 ms, doubling to 30 s, giving up after 10 minutes, and
  re-authenticates with a password held in memory or a resume token.
- A resume token lets a new login displace the old, still-open server session. Without it, a
  second login is refused until the old session times out.

**Re-punch, peer to peer.**
- P2P starts on the server relay; a background campaign hole-punches or uses TURN and upgrades
  the channel in place (`SDK:citadel_proto/src/proto/peer/p2p_campaign.rs:1-25`).
- If the direct route dies, traffic falls back to the relay automatically, and in-flight direct
  messages are journaled and resent (`SDK:citadel_proto/src/proto/peer/direct_journal.rs`).
- Re-punching retries 3 times (2 s doubling to 60 s), then parks until something re-arms it. The
  agent's supervisor re-arms on a network change (`if-watch`), which also rebinds client QUIC sockets.

**What a drop loses.**
- Frames in flight on the **relay** route: not journaled ("its loss ends the session anyway").
- Peer links: torn down on a C2S drop and redialled.
- The C2S ratchet: every connect installs a fresh one.
- ILM queues survive a reconnect, and survive a restart only if the agent's backend is persistent.

**QUIC migration.** Enabled on the server side of QUIC. Client to server runs over a WebSocket
into the tenant Durable Object, so it never migrates.

**Answer to "does it auto-reconnect when the link drops?"** Partly. The agent redials the server
and re-punches peers, and a direct-route loss falls back to the relay without losing messages.
But each C2S reconnect is a **new session**: relay frames in flight are lost, peer links restart,
and the server may hold the dead session for up to an hour. A session that survives a tower
handover, with only the link swapped underneath, does not exist yet.

## 1.2 ILM: where undelivered messages wait

- **On the sender only.** One ILM per account in the agent, queued in the agent's backend. The
  server stores no direct-message payloads; its peer mailbox holds peer signals only.
- If the recipient is offline, the message waits until both are online together. If the sender
  sleeps or closes, nothing delivers it.
- The agent's default backend is in-memory, so a restart loses the queue (docker-compose sets
  `filesystem`; the native installers are unconfirmed).
- Ids are dense per (sender CID, peer CID); acks are cumulative with a send window of 8; the head
  is retransmitted about every second. Over 1024 pending per peer, new sends are refused. Nothing
  expires.
- Order is not strict: after 20 s a held message is delivered out of order, and after a long
  stall already-acknowledged messages can be resent.
- Group traffic differs: SDK group backlogs and workspace room pages are stored server-side.

## 1.3 One session per CID

The server keeps one session per CID (`SDK:citadel_proto/src/proto/session_manager.rs:146`). A
second login either displaces the first (force login or resume token) or is refused; two never
coexist. The assumption runs through:
- the server session map, peer routing and online checks;
- the peer layer (one incarnation per CID; the mailbox is drained by the first connect);
- the account's single session-crypto slot, replaced on every connect;
- virtual connections, keyed by peer CID, and P2P registration by CID pair;
- the agent's `server_connection_map`, ILM's id space, and the UI's CID routing.

Keying by (CID, device) is a large change touching the wire, admission, crypto storage and every
routing site. Whether the packet header has room for a device id is unconfirmed.

## 1.4 Transports in the browser

- Built and compiled only for wasm: WebSocket client-to-server, WebRTC DataChannel P2P, server-relayed
  signaling, and a serverless browser-to-browser mode with Firebase signaling.
- SDK CI runs clippy for `wasm32-unknown-unknown`, `wasm-pack` tests, and a headless-Chrome test
  where two WASM clients reach a native server over WebSocket and then go P2P over WebRTC.
- Untested: the serverless and signaling modules have no tests; the WASM client-to-server test runs
  only from the Makefile.
- A native server accepts WebSocket via `NodeBuilder::with_websocket_listener`; the tenant DO
  injects its own WebSocket listener. Our native workspace server does not enable it.
- **WebTransport:** absent from the SDK. Cloudflare Workers and Durable Objects have no QUIC or
  HTTP/3 implementation, and workerd's maintainers have said it is not a priority
  ([workerd #6451](https://github.com/cloudflare/workerd/issues/6451)). It needs our own QUIC endpoint.

## 1.5 Server storage a mailbox could use

- The SDK's `BackendConnection` offers a per-CID byte map (store, get, remove, by key) over
  in-memory, filesystem, OPFS, SQL, Redis and host SQL backends. It has **no transaction,
  compare-and-swap or TTL primitive**.
- The tenant Durable Object runs the server as wasm on DO SQLite and wraps statements in
  `transactionSync`, so atomic multi-row writes are available there, just not through the trait.
- Sessions and ratchets live only in the DO's memory, and its sockets do not hibernate, so an
  eviction or deploy drops every client at once.

## 1.6 Push

Nothing exists in the SDK, agent, kernel, UI service worker or tenant Worker
(`citadel-workspaces/docs/ROBUSTNESS.md` #89: no PushManager, no push listener).

## 1.7 Not confirmed

- What the native installers set as the agent backend.
- Whether the packet header has a spare field for a device or connection id.
- Whether room message content is end-to-end encrypted before the server stores it.
- The keep-alive timeout the agent passes in production.
