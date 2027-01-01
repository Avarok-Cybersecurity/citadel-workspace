# Connections and streams

Part of the [0.13 design](README.md). Covers the wire format (§3), edge lifetime (§4.2),
streams and flow control (§4.4), and the scheduler and path model (§4.5). The handshake is in
[handshake.md](handshake.md); rekey is in [ratchets-per-edge.md](ratchets-per-edge.md).

## 3. Wire format

### 3.1 Header

`HdpHeader` keeps its 64 bytes byte-for-byte and gains a 32-byte tail.
`HDP_HEADER_BYTE_LEN = 96`.

| Offset | Field | Note |
|---|---|---|
| 0–63 | unchanged | `protocol_version` stays at offset 4. |
| 64 | `edge: U128` | Zero only in SYN, SYN_ACK, `SynStale`, `SynRetry`, `BundleUnknown` and HALT. |
| 80 | `stream: U32` | |
| 84 | `packet_id: U64` | Per (edge, stream, direction), from 0. |
| 92 | `lane: u8` | Associated data. |
| 93 | `flags: u8` | bit 0 `OPEN`, bit 1 `FIN`. |
| 94 | `reserved: U16` | Zero; refused otherwise. |

### 3.2 Version peek

- `version_gate::peek_protocol_version(bytes)` reads offset 4..8 at the carrier's first-frame
  dispatcher, before any routing.
- A first frame with minor below 13 gets the legacy 64-byte HALT (code 550) from
  `craft_halt_legacy`, the only retained legacy encoder.
- A pre-key refusal sets `VersionSuspect`. It becomes terminal `UpdateRequired` only after
  `VERSION_REFUSAL_CONFIRMATIONS = 2` fresh carriers, or on corroboration from the tenant's
  `/.well-known/citadel-version` or the agent greeting. A terminal state is rechecked every
  `version_recheck_interval`.

### 3.3 Nonce derivation

See [ratchets-per-edge.md](ratchets-per-edge.md). The nonce input is
`(version, direction, stream, packet id)`; a journal resend is byte-identical.

### 3.4 Carriers and framing

`misc/primary_frame.rs` is unchanged: a `u32` length plus one packet.

- **QUIC and WebTransport, end to end.** One native bidi stream per `(edge, stream)`.
- **TCP and WebSocket.** All streams share the pipe; the carrier window of §4.5 applies.
- **Unreliable media** stays a datagram path with `class = Media`.
- `MAX_CARRIER_STREAMS = 1024`. Beyond it: `REFUSED { CarrierStreams }`.
- No first packet back within `stream_open_timeout`: the client falls back to WebSocket.

**wt-edge is a hop with backpressure, never a policer (closes R44, V49).**

- New path `/wt/13`, served beside `/wt`.
- Client side: one WT stream per `(edge, stream)`. DO side: one WebSocket carrying hop framing
  `{ wt_stream_ref, bytes }`.
- **Per-stream hop credit.** Each end of the DO leg grants `HOP_CREDIT { wt_stream_ref, limit }`
  (absolute) per stream. The edge cannot read sealed stream credit and does not need to.
  - *Upstream:* when the DO-leg queue for a stream is full, the edge stops reading that client
    WT stream, so QUIC flow control pushes back on the client.
  - *Downstream:* when the client's WT stream is not writable, the edge withholds `HOP_CREDIT`
    for that stream from the DO.
- **No overflow path ends a session.** A queue never overflows, because the edge stops reading.
- **Fixed edge memory.** Per-stream queues are carved from a per-session budget
  (`edge_session_bytes`) and a per-source-address budget (`edge_source_bytes`), both
  operator-required and independent of end-to-end windows. A session at its budget opens no
  further WT stream until one closes.
- The edge schedules upstream by the `lane` byte at offset 92: strict Control, then weighted as
  §4.5. Control bytes are exempt from hop credit up to `CARRIER_CONTROL_HEADROOM`.
- The Worker marks the carrier kind `EdgeHop` and forwards the client address. A hop carrier
  without a forwarded client address is refused; the edge's own address is never used as a
  rate-limit source (V44).
- Before the upstream node signals `HandshakeComplete`, only native streams 0 and 1 are accepted.

## 4.2 Edge lifetime

**Resume keys.** At creation both ends derive
`resume_key = ratchet_v0.export_secret("citadel/0.13/resume/c2s", ConnectionId)` and hold it in
memory for the edge's life.

**Every resume MAC is over a typed transcript (closes V8).**

```
mac = MAC(resume_key, TranscriptHash(label_for_this_message_type, cid,
          [role bit of the sender, EdgeId, H(proposal), message fields]))
H(proposal) = H(target ‖ new carrier or endpoint ‖ proposer nonce)
```

Labels: `resume/c2s/propose`, `/accept`, `/refuse`; `resume/pair/propose`, `/accept`,
`/confirm`, `/half-accept`, `/refuse`. No MAC of one type or direction verifies as another, so
reflection and cross-type replay fail.

**Open ⇄ Held (carrier loss): propose, accept with a challenge, confirm (closes R3, R19, V23).**

1. **Propose.** `Reattach { ConnectionId, target, nonce_c, mac }` on the new carrier,
   `target = max(last known, last proposed) + 1`, raised on every retry.
2. **Accept.** The server accepts any `target > current` and records
   `pending = (target, carrier, nonce_c, challenge_s)`. `challenge_s` is drawn per carrier. It
   answers `ReattachAccept { target, nonce_c, challenge_s, mac }`. An identical repeat on the
   same carrier gets the identical answer.
3. **Confirm.** The client sends `ReattachConfirm { target, nonce_c, challenge_s }` as a new
   packet sealed under the edge ratchet on stream 0. The server commits only on this message.
   - A held-back keep-alive cannot commit the swap.
   - A `Reattach` copied onto an attacker's carrier draws a different challenge, which the
     attacker cannot confirm.
4. **Refusal** is MAC'd under `/refuse`, echoes `nonce_c`, and names the authoritative
   `current`. A refusal with an unknown nonce is ignored, so an old refusal cannot be replayed
   to push the proposer backwards.

After the commit:

- the stream-0 control journal (§4.4) and each data journal resend byte-identical packets;
- absolute limits are re-sent;
- the old carrier is closed;
- the Worker is told the new carrier replaces the old one in the count.

After `reattach_grace` in Held the edge goes to Closing.

**Liveness.** A missed keep-alive deadline moves an Open edge to Held. A stream-0 `PROBE` must
be answered within `edge_probe_deadline`.

**Close capability.** `close_cap = ratchet_v0.export_secret("…/c2s/close-cap", ConnectionId)`.
It travels only in `PROOF`, after the server is authenticated (V12). A later edge of the same
(cid, device) may list it in `supersedes`; an edge whose attach is not yet confirmed may
supersede only edges of its own replica.

**Closing.** A graceful stop flushes accepted sends within the existing deadline and reports the
rest as rejected. Its pair edges are parked ([pair-edges-and-ownership.md](pair-edges-and-ownership.md) §4.7).

**Process restart.** The node opens a new edge per account with its `NodeCredential` and
`supersedes` naming its previous edge.

## 4.4 Streams and flow control

```
(none) ─first packet with OPEN→ Open ─FIN each way→ HalfClosed → Closed
                                  └─RESET / edge close→ Closed
```

**Open.** Packet 0 carries `OPEN` and `{ class, owner tag, initial receive limit }`. Each end
keeps a never-freed anti-replay record of opened ids.

**Close.** `FIN` in-band with the final offset. `RESET` and `RESET_ACK` are on stream 0.

**Stream 0 is acknowledged and journalled (closes V21).**

- Every stream-0 frame that changes state has a packet id and stays in a bounded *control
  journal* until acknowledged. This covers rekey steps, `RESET`, `RESET_ACK`, truncation,
  re-root messages, seat messages and credit.
- `CTRL_ACK { through_packet_id }` is cumulative. It is carried in every `CREDIT_BATCH` and
  every keep-alive, and is itself never journalled.
- After every carrier-swap commit the control journal is re-sent first. It is exempt from all
  windows.
- Every control frame is idempotent by packet id: a duplicate is acknowledged and ignored.
- The journal is bounded at `CONTROL_JOURNAL_MAX = 64 KiB`. A sender at the bound stops
  originating new control work (no new rekey, open or reset) until acknowledged. Keep-alives
  and `CTRL_ACK` always flow.

**Data credit is absolute and carries the acknowledgement.**

- `STREAM_CREDIT { stream, limit, acked }`.
- The sender frees journal bytes below `acked` and never sends beyond
  `min(limit, acked + window)`.
- All pending credit and carrier acknowledgements are coalesced into one `CREDIT_BATCH` per
  scheduler pass.
- A packet beyond its limit closes the edge with `FlowControlViolation`.

**Windows auto-tune** from the path model of §4.5. The floor is the table value divided by 4;
the ceiling is the pool slot size ([server.md](server.md) §9.3).

| Class | Carries | Max concurrent | Initial window |
|---|---|---|---|
| Control (stream 0) | handshake tail, keep-alive, rekey, truncate, credit, acks, reattach, probe | 1 | no credit; journalled |
| Signal | peer signals, presence, group key material, ephemeral frames | 1 | 64 KiB |
| Log | the account log feed and acks | 1 (C2S only) | 256 KiB |
| App | one window's small requests and responses | 1 per `WindowId`, at most `MAX_WINDOWS_PER_EDGE` (operator, ≤ 32) | 64 KiB |
| Doc | one open document's appends, pulls and awareness | 8 per window | 64 KiB |
| AppBody | one request or response body above `APP_DETACH_THRESHOLD` (64 KiB); every iHTTP body | 8 per window | 256 KiB |
| Chat | durable ILM frames (fast path) | 1 per pair edge | 256 KiB |
| Group / GroupBacklog | live frames / backlog replay | 1 each | 256 KiB |
| Bulk | one transfer, RE-VFS pull or replica sync | `MAX_BULK_STREAMS_PER_EDGE` (operator, ≤ 16) | 256 KiB |
| Media | call datagrams | 4 legs | no credit; granted rate |

**App requests are independent (closes V46).**

- The `owner tag` in `OPEN` names the `WindowId`. Windows share nothing: tab A's download
  cannot hold tab B's edit.
- An App stream carries only messages up to `APP_DETACH_THRESHOLD`. Larger bodies and all iHTTP
  bodies go on their own `AppBody` stream, generated lazily under credit.
- Detached streams are counted per window. A window at its cap is refused `Busy` for its next
  large request; other windows are unaffected.
- A stall reset fails only the requests of the stream that stalled.
- A node with one window (phone, single-tab mode) has one App stream.

**Group.** Live and backlog are separate streams. The receiver drains into per-group bounded
queues; a full queue makes that group fall back to its backlog cursor.

**Stalled consumer.** Either end may `RESET` a stream blocked for `stream_stall_timeout`.

**Churn and cardinality.** `OPEN` is limited by `stream_open_rate`; abuse closes the edge with
`StreamChurn`. A class-cap violation resets the edge with `ClassAbuse`.

## 4.5 Scheduler and path model

1. **Control**, strict first, in two sub-buckets.
   - *Liveness and rekey*: a reserved bucket that credit frames cannot consume.
   - *Management*: bounded by `control_rate`.
   - An edge is never closed for credit-frame volume.
2. **Media**, next: a drop-oldest queue of about 200 ms per leg, policed at the granted rate.
3. **Everything else by two-level weighted deficit round-robin**: classes, then streams within
   a class.

| Class | Weight |
|---|---|
| Signal, Chat, App, Doc, Log (caught up), Relay | 4 each |
| Group | 2 |
| Log (behind), GroupBacklog, Bulk, AppBody | 1 each |

**Relay class.** Round-robin per source account, then per route. Within a route `Interactive`
goes before `Bulk`, policed by `relay_interactive_rate`.

**Path model (closes R45, V41).** Revision 3 sized windows as acknowledged rate times a target
delay. That formula shrinks geometrically whenever RTT exceeds the target, and never grows from
an app-limited sample. It is replaced by a BBR-style model per carrier.

- `max_bw`: a windowed maximum of delivery-rate samples over the last 10 round trips. **A
  sample taken while the sender had nothing more to send is marked app-limited and never lowers
  `max_bw`.**
- `min_rtt`: the minimum of `CARRIER_ACK` round-trip samples over 10 s, refreshed by a short
  probe.
- **Startup.** A carrier with no model, or idle past `path_model_idle`, doubles its window each
  round trip until the delivery rate stops growing by 25% for three rounds.
- **Steady state.**
  `carrier_window = clamp(max_bw × max(min_rtt, carrier_target_delay) × gain, 2 × packet_max, ceiling)`.
  The gain cycles over 8 phases: one at 1.25 to probe up, one at 0.75 to drain, six at 1.0.
- `packet_max` for Bulk-class data is `clamp(max_bw × 50 ms, 1200 B, 16 KiB)`.
- Stream windows and the relay route buffer use the same `max_bw` and `min_rtt`.
- On QUIC and WebTransport the transport's own congestion control applies; only stream windows
  use the model.

**Carrier window for byte pipes (TCP, WebSocket, the wt-edge DO leg).**

- `CARRIER_ACK { received }` is absolute.
- A *data* packet is released only while unacknowledged data bytes are under the carrier window.
- **Control exemption.** Stream 0 is never gated and not counted. It is bounded by the Control
  buckets and `CARRIER_CONTROL_HEADROOM = 16 KiB`.
- **Media accounting (V42).** Media bytes count as in-flight bytes. Data may use at most
  `carrier_window − reserved_media`, where
  `reserved_media = granted media rate × max(min_rtt, carrier_target_delay)` while a call is
  up. Media is not delayed behind a full window, and Bulk cannot fill the window on top of it.
