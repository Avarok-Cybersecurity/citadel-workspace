# 15. WebTransport datagrams

The owner's question: "I learned that WebTransport supports unreliable for streaming. Do we use
this for streaming as well?"

**For Chromium, not yet** (owner decision, 2026-12-25). WebTransport here accepts post-quantum key
exchange only, and Chromium offers none in a WebTransport session, so Chrome and Edge use the
WebSocket paths until it does. Safari, Firefox and native clients are unaffected. Section 15.7.

## 15.1 The answer

**No.** Our WebTransport link carries one reliable, ordered stream and nothing else. Unreliable
datagrams are used on three other transports, and WebTransport is not one of them.

| Transport | Unreliable datagrams? | Evidence |
|---|---|---|
| Native QUIC | yes | `citadel-protocol/citadel_proto/src/proto/misc/udp_internal_interface/quic.rs:64` reads them, `:153` sends them |
| A hole-punched UDP socket | yes | `citadel-protocol/citadel_proto/src/proto/misc/udp_internal_interface/mod.rs:4-6` lists the three native transports |
| WebRTC data channel, unordered, no retransmits | yes, native and browser | the browser's only datagram transport: `citadel-protocol/citadel_proto/src/proto/misc/udp_internal_interface/wasm.rs:1-2`, `:20-22` |
| **WebTransport** | **no** | below |

What the code shows for WebTransport:

- **In the browser.** The binding declares the constructor, `ready`, `closed`,
  `createBidirectionalStream` and `close`. There is no `datagrams`
  (`citadel-protocol/citadel_proto/src/proto/misc/wasm_stream_wt.rs:24-38`). It opens one stream
  (`:89`).
- **Natively.** "one bidirectional stream of one WebTransport session carries the C2S bytes a
  WebSocket carries" (`citadel-protocol/citadel_proto/src/proto/misc/native_webtransport.rs:1-2`).
  The listener accepts that one stream (`:176`).
- **No datagram channel can be made from it.** A session gets a datagram channel either from its
  QUIC connection or from a hole punch. Only the raw-QUIC stream kind hands its connection over;
  WebSocket and WebTransport return nothing
  (`citadel-protocol/citadel_proto/src/proto/misc/net.rs:113-118`).
- **In a browser there is no client-server datagram channel at all.** Both hooks default to "none"
  (`citadel-protocol/citadel_proto/src/proto/misc/platform_ops.rs:88-123`) and the browser's
  implementation overrides neither
  (`citadel-protocol/citadel_proto/src/proto/misc/wasm_p2p.rs`).
- **At our edge.** "browser WebTransport in, a hosted workspace's WebSocket out"
  (`deploy/wt-edge/src/lib.rs:1`). It copies one stream to one WebSocket
  (`deploy/wt-edge/src/pump.rs:1-7`). The hosted server behind it speaks only WebSocket.
- **The only WebTransport datagrams in the tree** are the edge's measurement echo
  (`deploy/wt-edge/src/probe.rs:24-31`). Its operations note says so: "only the probe uses them
  (sessions are streams)" (`deploy/turn/README.md`, "WebTransport edge").
- The one use of `enable_h3_datagrams` is a test that builds a settings frame by hand
  (`citadel-protocol/citadel_proto/src/proto/misc/native_wt_split_settings_tests.rs:35`).

## 15.2 So what carries call media from a browser

Media asks for the connection's datagram channel and, if there is none within its wait, uses the
reliable channel instead (`citadel-protocol/citadel_sdk/src/media/mod.rs:6-11`).

| The call's path | Media rides |
|---|---|
| Browser to browser, direct or through TURN | a WebRTC data channel: unreliable. This is the normal case |
| Through the workspace server's relay, the last resort | the reliable stream. **This is the fallback the question is about**, and WebTransport does not improve it today: over WebTransport it is still one ordered stream, and past the edge it is a WebSocket |

So yes: any media that has to cross the client-server link, whether that link is a WebSocket or
WebTransport, falls back to a reliable stream. The SDK's own notes add that media is never moved
onto the server relay when another path exists.

## 15.3 What it would take

| Piece | Work |
|---|---|
| Browser | add `datagrams` to the binding: its readable and writable ends and `maxDatagramSize`. Supported since Chrome 97, Firefox 114 and Safari 26.4 |
| Native | the WebTransport library already exposes `send_datagram` and `receive_datagram` on a session. The edge's probe echoes with them, and its browser proof exchanges them with a real browser (`deploy/wt-edge/browser-proof.mjs`) |
| SDK | one more implementation of the datagram socket trait (`DatagramCitadelSocket`, `udp_internal_interface/mod.rs:39-51`), beside QUIC, raw UDP and WebRTC. Everything above it is unchanged |
| Encryption | nothing: a datagram is sealed before it reaches the socket, whichever socket it is |
| Order and loss | unordered and lossy, like the others. Media's jitter buffer and the VPN's reassembly already assume that |
| Size | the session's `maxDatagramSize`, about 1,200 bytes, minus our 96: the same budget rule as [04](04-data-path.md) section 4.5 |
| Early loss | the edge's notes record that early echoes were lost while it probed the path MTU, and that this "must be re-measured" before media uses it. Measure first |
| Fallback | the reliable stream, as now; the two ends agree on which, as media already does |
| **The far end** | the real work. See below |

**The far end decides whether it helps.**

1. **A native server that terminates WebTransport itself.** Datagrams run end to end. This is the
   self-hosted server, and it is where VPN benefits: a client on a network that passes only
   HTTPS-looking QUIC gets a datagram path to an exit.
2. **Our edge in front of the hosted server.** Behind the edge is a WebSocket. Datagrams could
   only go as far as the edge. Two things could meet them there:
   - *The edge relays datagrams between two members' sessions*, as a relay for peer traffic. This
     is the "WebTransport edge as a media relay" already anticipated in the path ranking. It keeps
     the edge keyless, and gives browsers a relay that works where WebRTC's does not. It is a
     relay-system feature.
   - *The edge turns datagrams into WebSocket messages toward the hosted server.* The lossy last
     mile would be unreliable and the clean leg reliable. It helps media in the last-resort case
     only, and is never allowed for VPN traffic, which must not cross that server.

## 15.4 Designed together with VPN

VPN packets and media fragments are the two users of datagrams. One piece of work serves both:

- the WebTransport datagram socket in the SDK (browser and native), behind the same trait;
- then, separately, the edge as a datagram relay for peers.

Neither is needed for phase 1 of VPN, which runs from the installed agent over QUIC or UDP. Both
remove the need for the reliable fallback of [04](04-data-path.md) section 4.6 wherever
WebTransport reaches.

The recommendation was a follow-up track after phase 1. **The owner decided otherwise (decision
11): this goes first.** WebTransport datagrams replace the current path for unreliable traffic,
on by default once the measurements pass, with the current path as the fallback.

## 15.5 The order for a client-server connection (owner decision)

`C2S_DATAGRAM_ORDER = [LinkQuic, LinkWebTransport, HolePunch]`, and the owner decided on
2026-12-24 that it is kept.

A client-server connection looking for a datagram channel tries, in this order: the datagrams of
its own link when that link is QUIC; the datagrams of its own link when that link is WebTransport;
and last a separate UDP hole punch. The first two cost nothing extra, because the connection is
already there. WebTransport datagrams replace the reliable-stream fallback and the relay case;
they do not displace a QUIC link's own datagrams.

## 15.6 Measured since, and the shape of the edge relay

The measurement section 15.3 asks for was run on 2026-12-24 by the lane building the edge relay.
Its figures, as that lane reported them and not re-run here:

- No early loss with no settle at all: datagrams of 200, 800 and 1,150 bytes, from a native client
  and from headless Chromium, through both edges; one lost in 2,400.
- A native session's limit is 1,350 bytes when ready and 1,413 a quarter of a second later.
- Chromium states a `maxDatagramSize` of 1,024, carries 1,200, and drops 1,250 and above entirely.
  That is a ceiling, not early loss.
- WebKit, measured since: carries 1,200 and none of 1,250, while stating a `maxDatagramSize` of
  65,535. Three of 1,000 were lost, all in the first 200 ms of one run of three at 1,150 bytes. Its
  writable side is `datagrams.createWritable()`, not `.writable`.
- Firefox is not measured yet. A CI job is the place for it, and "on by default" does not cover
  Firefox until that job has passed: `.github/workflows/wt-datagram-browsers.yml` measures all three
  engines on GitHub's runners and records each table in its run's summary; the passing run is cited
  in `deploy/turn/README.md` "Datagrams".

So the stated limit is wrong in both directions, one engine low and one high, and every engine
measured stops at 1,200. A fixed constant with a proof per session is the only sound rule.

The relay between two members, as agreed with that lane:

| | |
|---|---|
| Addressing | a pairing token at CONNECT. The edge never parses a datagram and stays keyless |
| Token | minted by the tenant Worker under a key derived from the relay's existing secret; it covers the version, the relay, the pair, the side, an expiry, an opaque workspace tag and the pair's rate ceiling |
| What is relayed | datagrams only: one in, at most one out, never larger. No partner: dropped |
| Budget | one fixed constant for this path, 1,200 bytes, enforced at the edge as well as by the ends. Each session proves it: a full-size keep-alive must be answered by the partner before the path counts as up, so a browser that starts enforcing its stated limit cannot pass small datagrams and silently lose large ones. The proof is retried across about a second, because early loss is real |
| Limits | pairs take at most 400 of the edge's 1,000 sessions, so workspace sessions are never starved and pairs lose first; a byte bucket per session and direction that drops rather than delays; 30 s alone, 120 s idle, 3,600 s at most, each an explicit setting with its own close code; renewal by a fresh token for the same side |
| Send buffer | small and explicit. The QUIC library's default of 1 MiB would queue seconds of stale media toward a slow partner before dropping any |
| In the SDK | one more datagram socket. The pair is the peer connection's unreliable channel; it is ranked and gated as our own relay, so VPN-tagged traffic stays off it unless the admin allowed that |
| Default | on once the measurements pass, with the current path as the fallback (decision 11). VPN-tagged traffic stays off it unless an admin allows that (decision 8). A pair follows the path policy's TURN rule ([08](08-relay-and-paths.md), section 8.3), and is on our edge by construction, so nothing has to say whose relay it is |

How a pair is asked for, as reviewed with the lane building the Worker's side:

- Each end asks the kernel for its own seat, naming the other member and a nonce. The kernel
  applies the gate TURN credentials pass to both members, orders the two, and has the host mint.
- Nothing is stored. The pair's id is derived from the relay's secret, the tenant, the two members
  and the nonce, so only those two can ever hold a seat, and each only its own.
- One end opens, by the rule the SDK already has for ties: the lower account id. Two ends opening
  at once would make two pairs that never meet.
- Asking again with the relay named is the renewal. A token is good for minutes, because it only
  admits the connection; the session's hour is the edge's limit.
- The mint knows no purpose. Whether VPN traffic may use the pair is the path policy's, held at
  the two ends (decision 8).
- Bytes relayed through pairs count against the workspace's relay allowance. Only our edges carry
  them, so the edge's own count is the meter: each edge reports what its pairs relayed, by
  workspace tag, and the tenant adds it to the one relay quota. This was open when the pair was
  designed and has been built since, on the integration branch. What an edge counted after its
  last report is lost if it restarts first.

How the opener tells the other end, as settled with the lane building the SDK's side:

- On the connection's negotiation lane, as one more negotiated setting: the seventh id, always
  compiled, because the datagram path is not behind the `vpn` feature. The lane is end to end,
  gone with the connection, never delivered to the application, and never used toward a peer
  whose greeting does not list the setting. A peer signal through the server was refused: the
  server need not see it. So was a frame in the application's message stream. That stream is
  the messaging layer's: an older agent would hand the frame to it as a message, and an offer
  sent through it would be journalled and delivered again to a connection it no longer
  describes. The SDK's coordination endpoint, which carries the TURN path's own offer, would
  serve as well but is private to the SDK: it is the choice only if the SDK drove the pair.
- The setting has three values: no pair, wanted, and a pair's nonce and relay. Either end may
  say it wants one, which costs nothing. Only the opener mints an opening seat and proposes a
  pair, so a crossing never wastes a mint, and two ends that fail together make one new attempt.
- Agreeing settles the pair's coordinates and nothing else. Each end then takes its seat and
  proves it. A seat refused, or a proof that fails, never reaches the negotiation, because the
  lane's fall-back is a deliberate drop and a pair is not worth a connection. For the same
  reason the setting's deadlines are long: the lane shares the application's ordered stream.
- Every new attempt is a new agreement with a fresh nonce. The edge closes a seat left alone, so
  two ends retrying on their own timers could miss each other for ever; the agreement is what
  makes them sit down together. Renewing in the same seat needs none.
- The agent drives it, because the demand (a call, the VPN) and the seat are both its own. The
  SDK keeps the mechanics: the setting's rules as one tested shell, the proof, the budget, the
  rank, the class gate and renewing in the seat.

Left for the other lanes when this was written, so that nothing was assumed done. The plan does
not track their progress; the integration branch does:

- **SDK:** the setting, its three values and its shell; the proof with retries; both forms of the
  browser's writable side; renewal at about 80% of the lifetime by a new session in the same
  seat; a meaning for each close code; the path classed as our own relay.
- **Agent:** opening the negotiation lane on a peer channel, which it has never done: once,
  before the channel is split, with one greeting that lists the pair's setting and the VPN roles.
  Then the demand, asking the kernel for seats, and attaching what it is given.
- **Worker and kernel:** minting a pair behind the relay-allowance check and the role gate that
  TURN credentials pass; renewal from the old token with membership checked again.
- **The relay hosts' tooling:** loading the previous secret during a rotation, which the token
  check already accepts; the heartbeat reporting how full the pair pool is.

## 15.7 Chromium: not until it offers a post-quantum hybrid (owner decision)

Every WebTransport listener of ours accepts post-quantum key exchange only
(`docs/plans/aws-lc-rs.md`, whose first question stands unchanged). Found on 2026-12-25 by the
lanes building it, and not re-run here: Chromium 147 offers no post-quantum group in a
WebTransport session, only classical ones, while its TLS over TCP offers the hybrid
X25519MLKEM768. WebKit 26.4 and Firefox 148 do offer one, and our listeners admit them, the
hybrid-only edge included. So the agent's loopback WebTransport refuses Chromium, and the edge
will once it is post-quantum only. The owner chose, the same day, to keep WebTransport that way.

- **WebTransport datagrams do not reach Chromium** until it offers a post-quantum hybrid in
  WebTransport. That is Chrome, Edge and every browser built on it. Safari and Firefox keep
  them, as native clients do.
- **Chromium always uses the WebSocket paths.** Its call media keeps the WebRTC data channel
  (section 15.2). The bridge at the agent's old address has to stay, because it is Chromium's
  only route to a post-quantum-only agent
  (`citadel-workspaces/src/lib/websocket-service/loopback-bridge.ts`).
- **The edge does not become post-quantum only until Chromium's fall-back is proven fast.** A
  Chromium that tries WebTransport first must be on WebSocket a moment later, and an end-to-end
  test has to show it. That test is a gate of the release that changes the edge.
- **Decision 11's "on by default" covers native clients, Safari and Firefox,** the last once
  its measurement has passed (section 15.6). Nothing in the page may promise Chromium
  WebTransport or its datagrams meanwhile.
