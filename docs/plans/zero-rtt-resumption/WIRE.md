# Wire and versions (item 7)

## 1. Version gate

- **New constant:** `ZERO_RTT_RESUME_SINCE: (u8, u8, u8) = (0, 12, 15)`, with `PATCH_VERSION`
  going from 14 to 15.
- **Why a patch and not a minor:** a patch is how every link feature since 0.12.9 shipped. The
  `constants.rs` comments explain that a deployed node's gate refuses any other minor, so bumping
  the minor would cut off installed clients.
- `version_gate::OLDEST_PEER_PROTOCOL_VERSION` stays at 0.12.10. Both ends test
  `ZERO_RTT_RESUME_SINCE` against the `adjacent_protocol_version` they learned at the session's
  own connect.
- A resume only ever goes to the server the session was made with, so the client always knows
  that server's version.
- **As shipped:** 0.12.15 carries v3 with the 1-RTT Redial (the constant is `RESUME_V3_SINCE`).
  The swap's new behaviour is gated on the next patch, `SWAP_SINCE = (0, 12, 16)`, with
  `PATCH_VERSION` going from 15 to 16, the same way: each end tests it against the other's
  `adjacent_protocol_version`. Zero-RTT Redial (SWAP.md §3) adds one frame, the client's
  confirmation written among its data as a raw primary-stream frame (`OutboundPacket::Raw`), never
  obfuscated, journaled or counted; it is the same `MAGIC_V3` confirmation frame 0.12.15 sends
  alone.

## 2. Fields added to existing messages

Each field is appended last, with `#[serde(default, deserialize_with = "ok_or_default")]`, the
same way `resume_grant`, `code` and `web_endpoint` were added (`packet_crafter.rs:534-576`). A
node that does not know a field skips it. A node that cannot parse a field reads `None`.

| Message | New field | Sent when |
|---|---|---|
| `DoConnectFinalStatusPacket` (connect SUCCESS, sealed) | `resumption: Option<ResumptionChallenge>` | the server is at or after SINCE, the client's STAGE0 header shows at or after SINCE, and the node's link mode is managed |
| none (owner's spec, "in the connect request") | none: see §3 | the resume code is the first frame of a new path, not a field of `DoConnectStage0Packet` |

```rust
pub struct ResumptionChallenge {   // 40 B, sealed inside the SUCCESS
    pub epoch: u64,                // 1 at connect; +1 per rotation
    pub a: u128,                   // CSPRNG, as ResumeToken::generate
    pub b: u128,
}
```

### Why the code is not a field of the connect request

The connect request (STAGE0) is already sealed under a **new** session's ratchet. Sending it
means running the whole login handshake first: the SYN/KEM stages, and the PQ `AUTH_CHALLENGE`
round trip. A field inside it cannot be zero-RTT.

The existing reattach puts the claim in a path's **first frame**, before the header obfuscator's
key frame. A server tells the two apart by a 16-byte magic (`reattach/frame.rs`). That is the
only place where "zero RTT" holds, so v3 keeps it there (Q2).

## 3. Path first frame and answer (replace reattach v2)

```rust
pub(crate) const MAGIC_V3: &[u8; 16] = b"citadel-reattac3";   // v2: "citadel-reattac2"

pub struct ResumeBinding {
    pub cid: u64,
    pub device: DeviceId,              // [u8;16]; selects the session, no trial decryption
    pub epoch: u64,                    // the challenge this proof answers
    pub attempt: u64,                  // strictly increasing per session (SessionLink)
    pub mode: ResumeMode,              // Migrate | Redial
    pub ratchet_version: u32,
    pub path_nonce: [u8; 32],          // fresh per attempt
    pub transport_binding: Option<[u8; 32]>, // TLS/QUIC exporter, phase 2 (DESIGN.md §4)
    pub received: u64, pub resend_floor: u64, pub sent: u64,
    pub rekey_abandoned: bool,
    pub resend_from: u64,              // Redial: first frame C writes after this one
    pub sig_scheme: ResumeSigScheme,   // None | FnDsa512Pornin03 | ... (CRYPTO.md §2)
}
pub struct Resume { pub binding: ResumeBinding, pub proof: Vec<u8>, pub sig: Vec<u8> }

pub enum ResumeAnswer {
    /// Sealed under the session's ratchet at `latest_version`: fixes F2.
    Resumed(Sealed<Resumed>),
    /// In the clear: there is no session (or no key) to seal under. A client never ends a
    /// session it still holds on an unsealed refusal alone (THREATS.md, forged refusals).
    Refused(ResumeRefusal),
}
pub struct Resumed {
    pub attempt: u64, pub path_nonce: [u8; 32],   // echoes: ties the answer to the request
    pub latest_version: u32, pub received: u64,
    pub confirm_nonce: [u8; 32],
    pub next_r: [u8; 32],             // extends the challenge chain (CRYPTO.md §3)
}
```

`ResumeRefusal` has the v2 variants plus four new ones. Variants are appended, never reordered.

| Variant | Meaning |
|---|---|
| `NotHeld`, `GraceExpired`, `StaleAttempt`, `ProofInvalid`, `JournalOverflow`, `RekeyAbandoned` | as in v2 |
| `UnknownEpoch` | the epoch is not current, and is not the previous one still unacknowledged |
| `OutsideWindow` | `ratchet_version` falls outside the window in DESIGN.md §6 |
| `SchemeMismatch` | the session registered no key, or a key of another scheme |
| `TheftSuspected` | the session has been ended (DESIGN.md §5) |
| `RateLimited` | THREATS.md §2 |

### Sizes

| Part | Bytes |
|---|---|
| Binding | about 170 |
| Proof (32-byte hash, 16-byte tag, 8-byte transient id, encoding) | about 60 |
| Signature (FN-DSA-512) | 666 |

A frame with the signature is about 900 B; without it, about 230 B. Both fit inside
`MAX_FIRST_FRAME_LEN` (4096) and inside one QUIC datagram.

## 4. Sealed in-session control frames

These are new `KEEP_ALIVE` `cmd_aux` values. 1 to 3 are taken by `PROBE`, `PROBE_REPLY` and
`LINK_ACK`, so the new ones take the next free values. Each is sealed and validated like
`LINK_ACK`. Each is journaled, except `REWIND`, which, like an ACK, is answered by state.

| Frame | Direction | Body | Purpose |
|---|---|---|---|
| `RESUME_KEY` | C→S | `scheme`, verifying key (897 B) | registers the session's resume key; accepted once per session |
| `RESUME_KEY` = 4, `RESUME_CHALLENGE` = 5, `RESUME_CHALLENGE_ACK` = 6 | | | the values as built |
| `RESUME_CHALLENGE` | S→C | `n`, `r` (32 B), sealed under the new version `v` | rotation, sent each time a rekey lands; the next link is derived, never sent (CRYPTO.md §3) |
| `RESUME_CHALLENGE_ACK` | C→S | `n`, in `context_info` | the client derived link `n`; its predecessor retires |
| `RESUME_CONFIRM` | C→S | `H(confirm_nonce)`, `first_seq` | the first frame on the new path; S commits on it |
| `CUTOVER` | both | `sent` | **changed (SWAP.md §2, design change):** the first frame on the new path, not the last on the old |
| `REWIND` / `REWIND_MARK` | both | `after` | recovery when the old path dies mid-cutover (SWAP.md §2) |

**As built, `CUTOVER`, `REWIND` and `REWIND_MARK` are raw link frames on the new path, not
keep-alives:** a frame opening with `b"citadel-swap-v01"` and then the frame's kind and its body,
sealed under the session's keys like the confirmation, over the direction, the resume's attempt
and `path_nonce`, and the count. The raw frame only delimits; a receiver acts on a count only once
its seal opened for this resume and this direction (SWAP.md §2). They exist only between two ends
at or after `SWAP_SINCE`. A swap frame that does not open is dropped, never acted on: a tampered
`CUTOVER` costs one seal deadline, then a `REWIND`. The client's first opened swap frame from the
server ends its Migrate, since the server writes one only after it committed.

**Rotation waits for its acknowledgement (owner-approved refinement).** The server issues no
link while the one before it is unacknowledged: a rekey that lands meanwhile does not rotate,
and the next one does. Without this, two rekeys while the client is cut off would leave an
honest client two links back, which the theft rule (DESIGN.md §5) cannot tell from a clone.
So an honest client is never more than one link behind, and the acknowledgement is an explicit
frame, `RESUME_CHALLENGE_ACK`, rather than the journal's count, which would need the index the
writer gave the rotation frame. A rotation frame the journal sends again after a resume
committed names a link the client has passed, and is ignored.

## 5. Old peers

| Client | Server | Behaviour |
|---|---|---|
| ≥ 0.12.16 | ≥ 0.12.16 | v3 with the swap: zero-RTT Redial (Migrate to follow) |
| 0.12.15 | ≥ 0.12.15 | v3 with the 1-RTT Redial: the client waits for `Resumed` before it writes |
| ≥ 0.12.16 | 0.12.15 | v3 with the 1-RTT Redial: the server reads only the confirmation before it commits |
| ≥ 0.12.15 | 0.12.10 to 0.12.14 | The server issues no challenge. The client never sends `MAGIC_V3` and heals with v2 as today. It has no Migrate: the WebTransport upgrade waits for the server to upgrade. |
| 0.12.10 to 0.12.14 | ≥ 0.12.15 | The server issues no challenge, because the STAGE0 header shows the old version. It keeps answering v2 for that session until `OLDEST_PEER_PROTOCOL_VERSION` passes 0.12.15. Then v2 is deleted, leaving one code path. |
| 0.12.9 | any | as today (`MAGIC_V1`, answered `NotHeld`) |

## 6. Downgrade

A session that was issued a challenge records `resume_scheme = V3 { sig: <registered scheme> }`.
Such a session refuses a v2 frame (`ProofInvalid`, logged as a downgrade). It also refuses a v3
frame with a weaker `sig_scheme` than the one registered.

An old server sends no challenge, so a new client never offers v3 to it. An on-path party that
strips the `resumption` field cannot reach it either, because the field is sealed inside the
SUCCESS. The worst case is a client that falls back to v2 against a genuinely old server, which
is today's behaviour.

## 7. TypeScript and the agent API

- `NodeRequest::MigrateSession { session_cid, to: MigratePath }` (`Home`, `To { addr, endpoint }`
  or `WebTransport(WebTransportPath)`) and `NodeResult::Migrate(MigrateResult { ticket,
  session_cid, outcome })`, whose `Err` is a `MigrateFailure` (`ServerPredatesMigrate` before
  anything is dialled, or `Failed`), as built (M2, then the WebTransport upgrade). The planned
  `LinkHeal(Migrated { from, to })` step is not emitted yet. They reach the TS bindings through
  `citadel-protocol-types-ts`.
- `ResumeTheftSuspected` is new. The agent surfaces it as a `SupervisorNotification` and ends the
  window's session.
- No UI change is required to ship. The windows may show the transport the session is on.
