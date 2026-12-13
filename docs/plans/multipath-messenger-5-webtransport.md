# MultipathMessenger, part 5: R6, WebTransport

Back to the [index](multipath-messenger.md). Part 4.3 holds the owner's answers this builds on
(M7, M10). Written against the converged R5 lines: SDK `feat/mobile-devices-r3` (7a9a7c3d), agent
`feat/r3-mailbox` (98101ec). Work happens on `feat/r6-webtransport` in each repo that changes.

## 5.1 Where WebTransport sits

WebTransport is one more way to carry a client's C2S byte stream to its server, and nothing above
the stream changes. The layers are the same as in part 2:

```text
 Messenger · ILM · mailbox · directory              unchanged: they see a FrameLink
   │ C2sServerPath / ChannelLink (agent)             unchanged: a FrameLink over the SDK's C2S channel
   │ Citadel session (PQ handshake, ratchet)         unchanged: runs over any byte stream
   ▼ GenericNetworkStream: TCP · TLS · QUIC · WebSocket · WebTransport   <- R6 adds the last
```

- **Browser ↔ server.** A WebTransport session carries exactly one bidirectional QUIC stream, and
  that stream carries the same bytes a WebSocket carries today. No datagrams: `FrameLink` is
  reliable and ordered (part 4.3), and the Citadel session already frames its own packets.
- **Beside the WebSocket, not instead of it.** A server keeps its WebSocket listener. WebTransport
  is an alternative route to the same server, so the server's identity stays its WebSocket URL
  (`WebSocketEndpoint`, which keys provisional connections, the endpoint store and the account's
  saved `web_endpoint`). One identity is the SSOT; the route under it is a dial-time choice.
- **Why the agent's FrameLinks need no change.** `C2sServerPath` and `ChannelLink` wrap the SDK's
  C2S channel, which sits above `GenericNetworkStream`. A session that rides a WebTransport stream
  produces the same channel, so the mailbox and messenger layers cannot tell, which is M8.

## 5.2 The PQ rule

Owner rule (2026-10-02): Citadel's own cryptography is post-quantum only (ML-KEM, ML-DSA), with no
ECDSA or Ed25519. WebTransport's TLS 1.3 inside QUIC is a **transport wrapper**, exactly like the
TLS of `wss://` today:

- It exists because browsers require it, and it authenticates the edge's hostname, not the user,
  the device or the server's Citadel identity.
- Every security property comes from the Citadel session inside it: the PQ handshake, the ratchet,
  device certificates and the sender-side checks of R5. A broken or intercepted outer TLS exposes
  only ciphertext, as it would for `wss://`.
- The outer certificate is a normal WebPKI certificate (ACME), because no browser accepts a PQ
  certificate yet. That is not Citadel crypto and does not break the rule.
- Recommended hardening, not a dependency: offer the hybrid `X25519MLKEM768` key exchange in the
  outer TLS where the TLS library supports it (rustls with the aws-lc-rs provider; Chrome and
  Firefox already offer it). It only helps against harvest-now-decrypt-later of the outer layer.
  Decision D3 below.

## 5.3 What gets built

### SDK (`Citadel-Protocol`)

| # | Piece | Notes |
|---|---|---|
| S1 | `WebTransportByteStream`: one WebTransport bidirectional stream as `AsyncRead + AsyncWrite`; `GenericNetworkStream::WebTransport` | Native, on `wtransport` 0.7 (quinn 0.11 and rustls 0.23, the versions the SDK already pins). A QUIC stream is already a byte stream, so no framing is added. |
| S2 | `GenericNetworkListener::new_webtransport` and `NodeBuilder::with_webtransport_listener(addr, identity)` | The TLS identity (certificate and key) is required. There is no self-signed default (PCND). It is merged beside the primary listener as the WebSocket one is. |
| S3 | `WebTransportEndpoint` (an `https://` URL) and a native dial | It is validated like `WebSocketEndpoint`: no credentials, no fragment. It is used by the edge's tests and by native clients reaching a hosted tenant. |
| S4 | Wasm dial: `WasmWebTransportStream` | It uses the browser's `WebTransport` through its own `wasm_bindgen` externs, so builds need no `web_sys_unstable_apis` cfg. It has the same buffered-callback shape as `WasmWebSocketStream`. |
| S5 | `ConnectRoute { websocket, webtransport: Option<_> }` and the race | See 5.4. The race policy is pure (SBIO), over a `Dial` trait, and tested with real in-process links. |
| S6 | `prefabs::edge::relay`: accept WebTransport, dial the server's WebSocket ingress, and pipe bytes both ways | This is the edge of M10. It holds no keys and parses nothing. The edge binary is a thin `main` over it (5.5). |
| S7 | Byte-stream conformance | One suite (round trip, order, sizes up to 1 MiB, half-close is EOF, the peer's drop is an error, not a hang). It runs over TCP, WebSocket, WebTransport, and WebTransport → edge → WebSocket. |

### Agent (`citadel-agent`)

| # | Piece | Notes |
|---|---|---|
| A1 | `ServerAddress` learns the WebTransport route of a hosted tenant | Derived from the tenant host by one function. The hostname pattern is D1, so it is a single constant until decided. |
| A2 | Dial through `ConnectRoute` | Used for `Register`, `Connect` and the heal path's redial, so a healed link races too. |
| A3 | The in-page agent offers WebTransport when the page has `WebTransport` | Feature detection is in the worker. Without it, the WebSocket is used as today. |
| A4 | The same `FrameLink` conformance over both routes | The existing `conformance::mailbox` and `forwarder` suites, plus `full_suite` over `ChannelLink`, run against one server through a WebSocket session and through a WebTransport session. It is one test body, parameterised by route. |

No change to `citadel-multipath`, the messenger, the mailbox or ILM. A diff in those during R6 is
a defect.

### Parent and Cloudflare

- **The tenant Durable Object is unchanged.** It keeps its WebSocket ingress, and the edge dials it
  like any browser. Workers cannot terminate QUIC ([workerd #6451]), so the DO never sees
  WebTransport (part 4.3 table).
- **The DO sees the edge's address, not the client's.** Anything in the DO keyed by client IP
  (rate limits, logs) must take the address from a header the edge sets. The DO trusts that header
  only when the edge authenticates, with a shared secret from the deploy secrets, never a default.
  That is a parent change in the DO's ingress, gated on D2.

[workerd #6451]: https://github.com/cloudflare/workerd/issues/6451

## 5.4 Fallbacks: the race

A client that has both routes races them, as M10 says (about 2 s):

1. Dial WebTransport first.
2. Dial the WebSocket when WebTransport fails, or when it is not established after
   `webtransport_head_start` (2 s, a required setting, never a constant in the dialer).
3. The first route whose transport handshake completes wins, and the other is dropped. For
   WebTransport that is TLS verified for the URL's host and the session's CONNECT answered, which
   a captive portal cannot fake; a bare QUIC or TCP connect does not count.
4. With no WebTransport route (self-hosted without one, an old browser, UDP blocked), the client
   dials the WebSocket exactly as today. There is no extra delay, because nothing is raced.

Failure modes the race covers:

| Network | Outcome |
|---|---|
| UDP blocked (corporate, some hotel Wi-Fi) | WebTransport never connects. The WebSocket starts at 2 s, or at once on an ICMP or QUIC error. |
| Edge down | WebTransport fails fast. WebSocket at once. |
| Lossy mobile | WebTransport wins. QUIC loss recovery has no TCP head-of-line blocking. |
| Browser without WebTransport | No race. WebSocket. |

The route that won is not remembered across sessions in this phase. Measure first (part 4.3: tail
latency and reconnect time on mobile before a second region), then decide whether a remembered
preference earns its state.

## 5.5 The edge

- `citadel-wt-edge`: a binary over `prefabs::edge::relay`.
  - It is configured entirely by explicit settings: listen address, certificate and key paths,
    the upstream WebSocket URL pattern, the edge secret and limits. A missing one refuses to
    start.
  - It maps `https://<org>.<edge-domain>/` to `wss://<org>.work.avarok.net/`. Only names under
    the configured suffix are relayed, so it is never an open proxy.
- **Limits:** concurrent sessions, bytes per second per session, and an idle timeout. All are
  required settings.
- **What it can see:** connection timing and sizes, as Cloudflare can for `wss://` today. It
  cannot read content: the bytes are the Citadel session's ciphertext.
- **Deploy:** it builds in CI like the agent images. The fleet, regions and ACME setup are D1. It
  runs nothing tenant-specific, so one edge serves every tenant.

## 5.6 What each agent gains

| | In-page agent (browser, phone) | Installed agent (native) |
|---|---|---|
| Hosted workspace (DO) | WebTransport to the edge. The handshake is one round trip for QUIC with TLS, against TCP, then TLS, then the WebSocket upgrade. There is no head-of-line blocking under loss. The race keeps the WebSocket as the floor. | The same: it reaches the DO through the edge instead of `wss://`. |
| Self-hosted server | WebTransport when the server enables S2 and holds a certificate the browser accepts (D4). | Little. It already dials TCP, TLS or QUIC directly. WebTransport is offered only to match the browser. |
| Network change | The browser decides on QUIC migration and the page cannot force it. The gain is a faster redial, because the heal path races too. | Its own QUIC path (P2P) is unchanged. C2S to a hosted tenant gains the faster redial. |

What it does not change: delivery guarantees (the outbox and mailbox already make a drop safe),
the P2P path, and push wake.

## 5.7 Proofs

- **SDK unit tests:**
  - S1: a stream's bytes round-trip, and the peer's close is EOF.
  - S3: refused URLs.
  - S5: the race's truth table over in-process `Dial`s: WebTransport wins; WebTransport hangs,
    so the WebSocket starts at the head start; WebTransport fails, so the WebSocket starts at
    once; both fail, giving one typed error naming both causes; a winner closes the loser.
- **SDK integration tests:**
  - A server with both listeners. One client signs in over WebSocket and one over WebTransport,
    and they exchange a relayed P2P message.
  - The S7 byte-stream suite over all four routes.
  - A session through the edge into a WebSocket-only server.
- **Agent integration test (A4):** the FrameLink, mailbox and forwarder conformance suites pass
  over both routes, from one test body.
- **Browser (CI, headless Chrome):** the in-page agent signs in over WebTransport to a native
  server, using a certificate pinned by `serverCertificateHashes` in the test only. It falls back
  to the WebSocket when the WebTransport port is closed.
- **Negative controls:**
  - S1: drop the final flush, and the size suite fails.
  - S5: make the race wait for WebTransport forever, and the UDP-blocked case times out.
  - The edge: relay a hostname outside the suffix, and the test that expects a refusal fails.
  - A4: point the WebTransport route at the WebSocket listener, and the test that asserts the
    route used fails.

## 5.8 Wire and versions

R6 changes no wire format. The bytes on the stream are the Citadel protocol, unchanged, and the
client learns the WebTransport route from its own configuration (A1). A later step can have the
server advertise its WebTransport URL beside `web_endpoint` (and certificate hashes, D4). That is
a wire change and would gate on a protocol version after 0.12.11 (R5's), so it is out of R6.

## 5.9 Decisions needed

| # | Question | Recommendation | Blocks |
|---|---|---|---|
| D1 | The edge's hostnames, regions and host | `<org>.wt.avarok.net` on one VPS region first, with ACME (DNS-01 through the deploy token, from CI only). Measure before a second region (part 4.3). Spectrum UDP only if DDoS becomes real. | Deploying the edge, and A1's constant. Code and tests do not wait. |
| D2 | How the DO learns the client's address behind the edge | A forwarded-address header, honoured only with the edge's shared secret (a deploy secret). | The parent DO change only. |
| D3 | Hybrid `X25519MLKEM768` in the outer TLS | Yes, on the edge and the native listener, through rustls with aws-lc-rs. It is defence in depth only (5.2), and it adds a C dependency to native builds. | Nothing. It lands as a follow-up if approved. |
| D4 | Certificates for self-hosted servers without a domain | ACME when there is a domain. Otherwise a short-lived self-signed certificate (14 days or less, ECDSA P-256, as browsers require) pinned by `serverCertificateHashes`, with the hash advertised by the server. That advertisement is the wire change of 5.8, so it comes after R6. | Self-hosted WebTransport without a domain. Hosted tenants do not need it. |
| D5 | Cloudflare products | None today: no Worker, DO or Container takes UDP (part 4.3). Revisit if workerd ships QUIC. | Nothing. |

**Status (2026-12-05): coordinator decisions, pending owner review.**

- **D2, D3 and D4:** accepted as recommended.
- **D5:** noted.
- **D1 stays open, for the owner.** The hostname scheme and the hosting are a cost and
  public-surface decision. The edge relay (S6) is built and proven only locally, against a
  WebSocket-only server. No VPS, DNS record, ACME account or Cloudflare resource is provisioned.
  Until D1 is decided, A1's WebTransport hostname is a single constant that names no deployed
  host.

## 5.10 Order of work

1. SDK: S1 and S7 (stream and suite, test first), S2 and S3 (listener and dial), S5 (race), S6
   (edge relay), then S4 (wasm) with the headless-Chrome test.
2. Agent: pin the SDK branch, then A4's test (red until the route exists), A1, A2 and A3.
3. Parent (after D1 and D2): the edge binary and its deploy, and the DO's forwarded-address
   ingress.
