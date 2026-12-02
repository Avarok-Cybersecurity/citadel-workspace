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
| **R4** Notify | Notifier loop with Web Push first; service-worker handler that opens the notice and fetches; PWA install guidance including iOS Home Screen. | A sleeping browser receives a message sent while it slept, end to end. |
| **R5** Devices | Device-keyed sessions in the SDK, server and agent; per-device crypto; fan-out. | Phone and laptop of one CID both online, both receive, neither displaces the other. |
| **R6** WebTransport | A QUIC/WebTransport front end outside Workers, relaying into the tenant DO, as one more `FrameLink`. | The same conformance suite passes over WebTransport as over WebSocket. |

R2 can start in parallel with R0 and R1. R5 is the largest and touches the wire, so it is versioned
and gated.

## 4.3 Owner answers (2026-12-02)

1. **Device limit (M9).** Not a constant: `ServerLimits` gains `max_user_concurrency`, the most
   devices one CID may have signed in at once. `ServerLimits` is already required for a server
   (`SDK:citadel_sdk/src/builder/node_builder_server_limits.rs`), so the limit has no default
   (PCND); the workspace TOML supplies it. A login past the limit is refused with a typed error
   that names the limit, never by displacing a device.
2. **Where WebTransport terminates (M10).** The protocol's business logic stays on the left of the
   I/O boundary; any path on the right that satisfies `FrameLink` is allowed. Candidate paths
   (Cloudflare Containers or Spectrum UDP to our own QUIC edge, a Rust WebTransport edge relaying
   frames into the tenant DO, a managed relay) are being compared; the comparison lands here as
   a table before R6 starts. Clients try WebTransport first and fall back to WebSocket.
3. **Preview (M11).** Sender and kind by default; the snippet is a per-user opt-in.
4. **Rooms (M12, M13).** Room delivery goes through the notify path, and part 3.7 adds the sound
   policy.
5. **Order (M14).** R0 has started.
