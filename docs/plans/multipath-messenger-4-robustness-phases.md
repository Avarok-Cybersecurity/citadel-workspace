# MultipathMessenger, part 4: robustness gaps and phases

Back to the [index](multipath-messenger.md).

## 4.1 Gaps found in today's code, ranked

| # | Severity | Gap (evidence in part 1) | Fix | Where |
|---|---|---|---|---|
| 1 | Critical | Direct messages queue only on the sender; nothing delivers while it sleeps. | Per-device server mailbox (part 3). | R3 |
| 2 | Critical | The agent's default backend is in-memory, so a restart loses ILM queues. | Persistent backend everywhere an agent runs; refuse to start without an explicit choice (PCND). | R0 |
| 3 | Critical | One session per CID: a second device displaces the first. | Device-keyed sessions (M1). | R5 |
| 4 | High | The server peer mailbox is drained before delivery is confirmed, and wiped on shutdown. | Take-then-ack, the same semantics as part 3.3. | R0 |
| 5 | High | The server learns a client is gone only after 15–45 minutes. | Server-side liveness: WebSocket close detection plus a short application-level probe; tunable keep-alive. | R0 |
| 6 | High | The tenant DO holds every session in memory with non-hibernating sockets; a deploy drops everyone. | Hibernating WebSockets, plus resume tokens kept on disk by the agent. | R1 |
| 7 | High | Relay frames in flight are lost on a drop. | End-to-end outbox (part 2.5): nothing is trusted to a link. | R2 |
| 8 | Medium | ILM delivers then marks delivered in two steps (duplicates on crash), breaks order after 20 s, and can resend acked messages after a stall. | One atomic commit for deliver + frontier; reordering by `seq` only; never resend below the acked frontier. | R2 |
| 9 | Medium | ILM stores each queue as one blob, rewritten per operation. | One row per item. | R2 |
| 10 | Medium | Caps are per peer only; nothing expires. | Total caps and TTL on every queue. | R2 |
| 11 | Medium | P2P re-punching parks after 3 tries. | Supervisor re-arms on network change and on a slow timer, already partly there; make it a tested invariant. | R1 |
| 12 | Low | If the network watcher stops, address changes go unnoticed. | Restart the watcher; alert on restart loops. | R1 |

Gaps 2, 4 and 5 are independent of the messenger and cheap. I recommend fixing them first, in
the current code, because they lose data today.

## 4.2 Phases

| Phase | Delivers | Proof |
|---|---|---|
| **R0** Fix-now | Gaps 2, 4, 5. | A test per gap that fails before the fix, plus its negative control. |
| **R1** Links that heal | `SupervisedLink`; finish the SDK stream swap so a session survives a link swap; hibernating DO sockets. | Kill the link mid-transfer in a test harness and on a real network change; the session and its ratchet survive. |
| **R2** The crate | `citadel-multipath`: traits, `plan()`, outbox, dedupe, in-memory paths and conformance suite; adapters over today's P2P channel and C2S. | Truth-table tests; property test under random flapping; benchmark proving the Direct path is no slower than today. |
| **R3** Mailbox | `MailboxStore` on DO SQLite; device directory; TTL and quota from TOML. | Crash between take and ack redelivers once; expiry produces a sender receipt; over-quota is refused visibly. |
| **R4** Mailbox hardening | Server operations leave the C2S stream for the session's own path (a demux), and `RateLimited` is retried with an explicit backoff; a native server keeps its mailbox across a restart through the existing storage traits, one row per item, with the same rules as the DO; a receipt waits until the recipient has committed the message, and the acks it still owes are saved in that same commit; the wake path needs only the mailbox; a revoked device's box goes with everything in it. A device is (CID, first device) behind one seam until R5. | Restart a native server: devices, cursors and items survive. A recipient that crashes between delivery and ack neither loses nor duplicates a message. A revoked device's items are gone. A real client against `wrangler dev` (local mode, in CI) deposits, takes and acks. |
| **R5** Devices and notices | Device-keyed sessions in the SDK, server and agent; per-device crypto; device keys published under ML-DSA device certificates, checked on publish; fan-out; the group mailbox. Notices: sealed per-device wake notices, the notifier loop with Web Push first, a service-worker handler that opens the notice and fetches, PWA install guidance including iOS Home Screen. | Phone and laptop of one CID both online, both receive, neither displaces the other. A sleeping browser receives a message sent while it slept, end to end. |
| **R6** WebTransport | A QUIC/WebTransport front end outside Workers, relaying into the tenant DO, as one more `FrameLink`. | The same conformance suite passes over WebTransport as over WebSocket. |

R2 can start in parallel with R0 and R1. Notices moved from R4 into R5 (2026-12-04): a sealed wake
notice is sealed to one device's key, so it cannot come before device keys. R5 is the largest and
touches the wire, so it is versioned
and gated.

## 4.3 Owner answers (2026-12-02)

1. **Device limit (M9).** Not a constant: `ServerLimits` gains `max_user_concurrency`, the most
   devices one CID may have signed in at once. `ServerLimits` is already required for a server
   (`SDK:citadel_sdk/src/builder/node_builder_server_limits.rs`), so the limit has no default
   (PCND); the workspace TOML supplies it. A login past the limit is refused with a typed error
   that names the limit, never by displacing a device.
2. **Where WebTransport terminates (M10).** The protocol's business logic stays on the left of the
   I/O boundary; any path on the right that satisfies `FrameLink` is allowed. Compared 2026-12-02
   (table below): **our own Rust WebTransport edge** (`wtransport`) on a small VPS fleet, with ACME
   certificates per region, relaying frames into the tenant DO over the WebSocket ingress it
   already has. Spectrum UDP goes in front only if DDoS exposure becomes real. The same edge can
   later host a WebRTC DataChannel endpoint. Clients race WebTransport against WebSocket (about
   2 s) and keep whichever is healthy first. Before adding a second region, measure reconnect time
   and tail latency on mobile against WebSocket.
3. **Preview (M11).** Sender and kind by default; the snippet is a per-user opt-in.
4. **Rooms (M12, M13).** Room delivery goes through the notify path, and part 3.7 adds the sound
   policy.
5. **Order (M14).** R0 has started.

### WebTransport termination options (2026-12-02)

| Option | Works today | Why / why not |
|---|---|---|
| Own Rust edge on VPS → WebSocket into the DO | Yes | Chrome, Firefox and Safari 26.4+ all ship WebTransport; ACME certificates; DO unchanged. We operate a UDP-facing fleet. |
| The same edge behind Spectrum UDP | Yes, paid add-on | Anycast and DDoS cover; fragments dropped, so QUIC packets stay ≤1200 bytes. |
| The same edge on Fly.io | Partly | No per-flow UDP balancing; a flow can move Machines mid-connection, which breaks QUIC. |
| Cloudflare Containers | No | HTTP and TCP ingress only, through their DO; no UDP ([docs](https://developers.cloudflare.com/containers/platform-details/)). |
| Cloudflare MoQ relay | No | Pub/sub over named tracks, beta; not a bidirectional stream service. |
| WebTransport in the DO itself | No | Workers have no QUIC stack and it is not planned ([workerd #6451](https://github.com/cloudflare/workerd/issues/6451)). |

Datagrams buy little: `FrameLink` is reliable and ordered, and the edge→DO leg is a WebSocket. The
gain is on the last mile: QUIC loss recovery, fast reconnect and connection migration on mobile.
