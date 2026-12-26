# MultipathMessenger: one messaging layer for direct, server and notify-based delivery

Status: design, revision 3. R0 to R4 are built on feature branches, not yet merged; R5 (devices and
notices) is built and R6 (WebTransport) is planned in part 5. Part 4.2 lists what each phase delivers. Written against `origin/master`
at 192920b8 (2026-12-02) and the Citadel SDK it pins, `rev=191a683c`. Every claim about current
behaviour cites the SDK as `SDK:<path>:<line>` at that revision; workspace paths are repo paths.

## The goal, in the owner's words

> "We need to design, using traits in a no-std crate, a 'MultipathMessenger': an abstraction that
> accepts an I/O method to the target user, and, an I/O to a central server, and, an optional I/O
> to a notification subsystem."

> "In the constrained case of mobile, we need to not send the packet straight to the user, and
> instead, 'send' it to the semi-persistent database, getting a pointer to the value. Then, the
> pointer is passed in a notification to the user."

The test: a message reaches every device of its recipient **whether or not the sender or the
recipient stays awake**, the direct path is no slower than today, and no layer above the I/O
boundary knows which transport carried a byte.

## Owner decisions so far

| # | Decision | Date |
|---|---|---|
| M1 | Each device of a CID has its **own crypto session**; devices share account state minus crypto. | 2026-12-02 |
| M2 | The sender may attach an **optional TTL**; the server's workspace TOML sets the cap (24 h for us). | 2026-12-02 |
| M3 | Every notice carries **preview metadata** (sender, kind, size, time, snippet), sealed. | 2026-12-02 |
| M4 | A message to a CID **fans out** to every device of that CID. | 2026-12-02 |
| M5 | The **server** decides a recipient is offline and turns a relay into a mailbox deposit. | 2026-12-02 |
| M6 | A direct send goes to **every online device**; the mailbox catches the offline ones. | 2026-12-02 |
| M7 | **WebTransport is supported** as a server transport, for versatility. | 2026-12-02 |
| M8 | Business logic never knows which transport it is on: transports are byte/frame links behind one trait (SBIO). | 2026-12-02 |
| M9 | The device limit per CID is a **required server argument on `NodeBuilder`** (`max_user_concurrency` in `ServerLimits`), not a constant. | 2026-12-02 |
| M10 | **Any I/O path that satisfies `FrameLink` is allowed** to carry the protocol, WebTransport included; where it terminates is an I/O choice (part 4.3). | 2026-12-02 |
| M11 | Lock-screen preview shows **sender and kind by default**; the snippet is opt-in. | 2026-12-02 |
| M12 | **Room delivery uses the notify path** too, so a sleeping member is woken for a mention. | 2026-12-02 |
| M13 | A notice kind may set **`background_beep_on_notification_emission`** (false unless the kind says so). Mentions (direct, `@everyone`, `@<subset>`) while the app is backgrounded play a distinct, subtle chime. | 2026-12-02 |
| M15 | Server liveness: keep-alive interval and timeout are an optional `NodeBuilder` server setting, defaulting to **30 s / 90 s** (owner-approved default). | 2026-12-02 |
| M14 | Order of work: **R0 now**, then R1 and R2 together, then R3 → R4 → R5 → R6. | 2026-12-02 |
| M16 | R4 is server-side mailbox hardening; per-device sealed wake notices move into R5 with the device keys, and device keys are signed with ML-DSA (part 4.2). | 2026-12-04 |

## The design in one screen

1. **Three layers.** Links (bytes over TCP, TLS, QUIC, WebSocket, WebTransport, WebRTC) → Paths
   (to a peer device, to the server, to the notifier) → the Messenger (routing, fan-out,
   reliability). Reconnecting, re-punching and migrating are **link** concerns; the messenger only
   ever sees a path's health change. Part 2.
2. **Reliability is end to end, links are best effort.** Every message is tracked by the messenger
   from send until the recipient device acknowledges it, whatever path carried it. A link that dies
   mid-flight loses nothing, because nothing was trusted to it. This closes today's gap where the
   relay route is not journaled. Parts 2 and 4.
3. **A per-device mailbox on the server** holds ciphertext sealed to the recipient device's ML-KEM
   key, with deposit / take / ack, the sender's TTL clamped to the configured cap, and a quota.
   Part 3.
4. **Notices are sealed instructions**, `Fetch { up_to }` or `Ring { call }`, plus a sealed
   preview. Only the server sends them, and it keeps retrying until the item is taken or expires.
   Part 3.
5. **One routing function**, `plan()`, pure and table-tested, picks Direct, Relay or Mailbox per
   recipient device. The direct case is one branch on cached health, so today's fast path is
   unchanged. Part 2.
6. **State splits at the type level**: `AccountState` (shared per CID, no keys) and `DeviceCrypto`
   (per device, no account data). Part 2.

## What exists today (summary; evidence in Part 1)

| Capability | Today |
|---|---|
| WebSocket server transport | Built (`with_websocket_listener`; the tenant DO injects WS). |
| Agent in WASM over WebSocket | Built; clippy on wasm32 and a headless-Chrome P2P test run in SDK CI. |
| WebRTC P2P | Built, relay-first with an in-place upgrade; signaling relayed by the server. |
| WebTransport | Absent. Cloudflare Workers/DOs cannot serve it. |
| Auto-reconnect C2S | In the **agent** (500 ms → 30 s backoff, gives up at 10 min), not the SDK. |
| Auto re-punch P2P | In the SDK, 3 attempts then parks until re-armed; the agent's supervisor re-arms. |
| Session survives a link swap | No. The SDK's managed link mode exists but its stream swap is unbuilt; every node runs `Legacy`. |
| Several devices per CID at once | No. A second login displaces the first or is refused. |
| Off-device store for direct messages | No. ILM queues on the **sender**; nothing delivers while it sleeps. |
| Push / wake | Nothing, anywhere. |

## Parts

| Part | Contents |
|---|---|
| [1. Findings](multipath-messenger-1-findings.md) | Reconnect, ILM, sessions per CID, transports, storage, push: what the code does, with evidence. |
| [2. The crate](multipath-messenger-2-traits.md) | The `no_std` traits, the state split, `plan()` and its truth table, links and reconnect. |
| [3. Mailbox and notices](multipath-messenger-3-mailbox-notify.md) | Wire types, mailbox semantics, TTL, the notifier's retry loop, the sealed preview. |
| [4. Robustness and phases](multipath-messenger-4-robustness-phases.md) | Ranked gaps and their fixes, delivery phases, open questions. |
| [5. WebTransport (R6)](multipath-messenger-5-webtransport.md) | Where WebTransport sits, the PQ rule, the race and fallbacks, the edge, proofs, decisions D1-D5. |
