# Zero-RTT session resumption at the Citadel protocol layer

Status: design, not implemented. Branch `docs/zero-rtt-resumption`, read against origin/master
9c45be3ba (agent 0.15.30, protocol 0.12.14).

| File | Covers |
|---|---|
| DESIGN.md | what exists, the owner's spec mapped onto it, the flows, binding, rotation, recency, client storage (items 1-3, 8) |
| CRYPTO.md | the answer function and the FN-DSA signature (items 4, 5) |
| SWAP.md | the cutover: atomicity, ordering, drains, and every neighbouring code path (item 6) |
| WIRE.md | fields, frames, versions, old peers (item 7) |
| THREATS.md | the threat model (item 9) |
| TESTS.md | proofs and their negative controls (item 10) |
| QUESTIONS.md | every departure from, or addition to, the owner's spec, with a recommended answer |

## 1. The owner's spec

> The server, when someone first successfully connects, sends 2 random u128's as the
> `resumption_challenge`. Later, to switch the session state to a new connection, the client
> provides in the connect request the optional resumption `code`: the latest ratchet version's
> encryption of the hash of the answer (the wrapping multiply of the two u128's), with an FN-DSA
> signature appended. Once the server verifies it (identity AND connection ownership AND
> recency), all that's needed is a simple, non-blocking swap of the two connections.

Purpose: "stable first, then upgrade with zero interruption". The client connects over
WebSocket, and later moves the live session onto WebTransport via the relay hosts. A second
purpose is a fast redial after a network change.

## 2. What already exists: most of this is built

The SDK already moves a live C2S session onto a fresh path without a new login. It is called
**reattach** (`citadel_proto/src/proto/link/reattach/`, protocol 0.12.9, journal 0.12.10). It is
on in production on every node: the DO server, the native server and the agent all build with
`LinkManagerMode::production()`, with `reattach_grace` 300 s (`link/production.rs`).

| Existing piece | What it does | Owner's spec equivalent |
|---|---|---|
| `ResumeToken` (`session_resume.rs`) | 32 random bytes, issued sealed inside the connect SUCCESS (`DoConnectFinalStatusPacket.resume_token`) | the 2 × u128 `resumption_challenge`, same size and channel |
| `Reattach { binding, proof }` (`reattach/mod.rs`) | the first frame of a fresh path, before any handshake | the resumption `code`, sent where the connect request would go |
| `seal_proof` (`reattach/proof.rs`) | `ratchet.encrypt("citadel/link/reattach/2" ‖ cid ‖ attempt ‖ token ‖ version)` under the client's latest usable ratchet | "the latest ratchet version's encryption of the hash of the answer" |
| `ReattachHolds::admit` (`reattach/holds.rs`) | grace, a strictly increasing `attempt`, then the proof | the server's verification |
| `link/swap.rs` `run_links` | the session, its ratchet and its outbound queue carry on over the next stream; `Ended::Displaced` takes a reattach over from a stream the server still thinks alive | the swap |
| C2S journal (`link/journal/`, `docs/c2s-journal.md`) | both ends count frames across streams and resend what the other lacks, as first sealed | no lost or duplicated messages |

So reattach is break-then-make: the client resumes only once its old stream has died. The owner
asks for make-before-break. This design is therefore **reattach v3**: the same module and the
same holds, extended. It is not a second mechanism beside it (SSOT). It adds:

1. a single-use, rotating challenge;
2. binding to the new connection;
3. a full transcript (finding F1 below);
4. sealed answers (finding F2 below);
5. an optional FN-DSA-512 signature;
6. a `Migrate` mode: make-before-break with commit-on-confirm (SWAP.md);
7. data sent at once on a redial, which is the actual zero RTT (SWAP.md §3).

### Two integrity gaps in today's reattach (fix in v3 whatever the owner decides)

- **F1: the binding is not in the proof.** `ReattachBinding` carries `received`, `resend_floor`,
  `sent` and `rekey_abandoned`, and its doc says `received` is "bound in the proof, so it cannot
  be altered". The transcript (`proof.rs:14-23`) binds only cid, attempt, token and version.
  Anyone who can read inside the outer transport can rewrite the counts in a captured or relayed
  reattach: Cloudflare in front of the DO, the WT edge, or any on-path party on a raw-TCP
  listener. The server then resends from a wrong frame, and the session loses frames without
  any error (an ordered channel stalls, or a rekey frame goes missing).
- **F2: the answer is unauthenticated.** `Reattached { latest_version, received }` is written in
  the clear (`frame::encode_answer`). If `received` is lowered, the client resends frames the
  server already counted, and the server counts them twice. If it is raised, frames are lost.

## 3. The protocol in one page

Notation: `S` is the server and `C` the client. `L` is S's latest usable C2S ratchet version.
`seal_v(x)` is `Ratchet::encrypt` under version `v` (the AEAD the session already uses: AES-GCM,
or ChaCha20-Poly1305 on wasm).

**Issue (at connect).** S's SUCCESS carries `resumption: ResumptionChallenge { epoch: 1,
a: u128, b: u128 }`, sealed like the rest of the SUCCESS. If the owner keeps the signature (Q5),
C draws an FN-DSA-512 keypair off the critical path and registers the verifying key in a sealed
`RESUME_KEY` frame. Until S holds that key, resumption is unavailable for the session.

**Rotate.** Each time S's `L` advances (a rekey lands), and after every committed resume, S
queues a sealed `RESUME_CHALLENGE { epoch+1, r }` frame on the session. Both ends derive the next
challenge from the previous one, `r` and a ratchet secret (the challenge chain, CRYPTO.md §3). The previous
challenge stays valid until the journal acknowledgement shows C counted the frame that carried
its successor (§6).

**Resume (the first frame of a new path).** C sends `Resume { binding, proof, sig }`:

```
binding = { cid, device, epoch, attempt, mode: Migrate|Redial, ratchet_version: v,
            path_nonce: [u8;32] (fresh), transport_binding: Option<[u8;32]>,
            received, resend_floor, sent, rekey_abandoned, resend_from }
answer  = H("citadel/resume/v3/answer" ‖ a ‖ b ‖ wrapping_mul(a,b))        (CRYPTO.md §1)
proof   = seal_v( H("citadel/resume/v3" ‖ server_id ‖ enc(binding) ‖ token ‖ answer) )
sig     = FN-DSA-512.sign(sk, "citadel/resume/v3/sig" ‖ enc(binding) ‖ proof)   (optional, Q5)
```

**Admit.** S runs its checks cheapest first and refuses at the first that fails (THREATS.md
§2). The proof must open under the held session's ratchet at `v`, with `v` inside the recency
window (§6). The signature must verify under the session's registered key. If all pass, the path
is **tentative**: S answers sealed `Resumed { echo(attempt, path_nonce), confirm_nonce,
next_challenge, received }`.

**Commit.** C answers on the new path with sealed `RESUME_CONFIRM { H(confirm_nonce) }`. When S
receives it, the swap commits. The challenge is consumed, `next_challenge` becomes current, and
the old path is drained and closed (SWAP.md). A tentative path that does not confirm within
`seal_deadline` is dropped, and nothing is consumed.

Round trips, beyond the transport's own handshake:

- **Redial:** 0. C writes Resume and then its data at once, and S writes as soon as it admits.
- **Migrate:** 1 to commit. The old path carries all traffic meanwhile, so there is no
  interruption.

No login, KEM, OPRF, password or Turnstile runs in either mode.

## 4. Binding to the new connection (item 1)

The owner's spec binds the code to the session but not to the connection that carries it.
Anyone who can see inside the outer transport can replay a captured code on a connection of
their own. That attacker still cannot read or write the session, because they hold no keys. What
they can do is take the pipe: the server would move the session onto a connection the client
does not hold.

**Where a per-connection value exists.** Facts from `citadel_wire`/`misc/`, the WT edge
(`origin/feat/wt-edge-fly:deploy/wt-edge`) and `deploy/tenant-worker`:

| Transport | TLS/QUIC ends at | Exporter at both Citadel ends? |
|---|---|---|
| raw TCP `OrderedReliable` | nobody | no: there is no TLS |
| native TLS-TCP `OrderedReliableSecure` | the Citadel server | **yes**: rustls 0.23 `export_keying_material`, reached through `tokio_rustls::TlsStream::{Client,Server}` |
| native QUIC (`P2P(.., Option<quinn::Connection>)`) | the Citadel server | **yes**: quinn 0.11 `Connection::export_keying_material` |
| native WebTransport, dialled direct | the Citadel server | **yes**, once `WebTransportByteStream` exposes its private `wtransport::Connection` (`export_keying_material`, wtransport connection.rs:370) |
| native WebSocket (`wss://`) | an HTTP edge; the server listener is plain TCP | no |
| browser WS / WT (`WasmStream`) | the browser and an edge | no: the JS APIs expose no exporter |
| Tenant DO (production) | Cloudflare; the DO gets a `WebSocketPair` | no |
| WT via the relay edge (wt-edge, `web_edge.rs`) | the edge, which dials a new `wss://` to the DO | no: one exporter per hop, none end to end |

Citadel's own handshake gives nothing usable here. A resume skips the handshake on the new path.
The header-obfuscator key frame is client-chosen and public (`packet.rs:373-433`). No hash of
the login transcript is kept.

**Design.** The binding works in two layers.

1. **Always:** a fresh client `path_nonce` sits in the binding, and **commit-on-confirm** (§3).
   The swap commits only when the new path returns `H(confirm_nonce)`. That nonce went out sealed
   on that same path, so only the holder of the ratchet can answer it, and only on a path that
   delivered the `Resumed`. A replayed code can at most open a tentative path. That path never
   commits, consumes nothing and alarms nothing, and in Migrate mode the old path keeps carrying
   all traffic. A party that can replay a code is a TLS terminator on the path (Cloudflare, the
   WT edge), or anyone on raw TCP. Diverting the pipe is then no worse than dropping packets,
   which such a party can do anyway.
2. **Where an exporter exists at both Citadel ends:**
   `transport_binding = TLS-Exporter("EXPORTER-citadel-resume-v3", cid ‖ device, 32)`. S computes
   the same value on the connection it terminated, and a mismatch is a cheap refusal before any
   AEAD. A replay is then refused outright instead of left tentative. C includes it only for an
   endpoint that S advertised as terminating TLS itself, because a proxy in front would make the
   values differ. No production path has an exporter today (every agent reaches a DO through
   Cloudflare), so this is phase 2 (Q1).

## 5. Single use and rotation (item 2)

- **Consumed on commit, not on admission.** If the challenge were consumed on admission, a
  `Resumed` lost with a dying path would leave C holding a spent challenge, and C's honest retry
  would look like theft. Under commit-on-confirm, C's confirm proves it received
  `next_challenge`, so after a commit an honest C never presents the old one again.
- **Theft rule.**
  - A proof over a consumed epoch that **opens and verifies**, with an attempt or `path_nonce`
    different from the committed one, could only have been made by a second holder of the
    session's keys. S ends the session on both paths, emits `NodeResult::ResumeTheftSuspected`
    and refuses `TheftSuspected`.
  - A byte-identical replay of the committed frame is only a replay. It is refused
    `StaleAttempt` and logged, with no alarm, because an observer could have captured it.
  - The rule catches clones that fell behind. A clone holding the current challenge is
    indistinguishable from C, and prevention there rests on the keys (THREATS.md).
- **Rotation on every rekey** (§3, Rotate): about 50 bytes sealed per rekey. Its value beyond the
  version window is modest (CRYPTO.md §1), but it costs almost nothing, and it gives S a handle to
  revoke resumability without ending the session: S withholds the next challenge.
- **At most one tentative path per session.** A newer valid attempt replaces it. Many tentatives
  are a DoS signal (THREATS.md §2).

## 6. Recency window (item 3)

Facts (`citadel_crypt`):

- `MAX_RATCHETS_IN_MEMORY` is 32 in every build.
- `borrow_hr(Some(v))` opens under any held version, including a provisional `v+1`.
- During a rekey round the Loser's `latest_usable_version` is `v+1` while the Leader's is still
  `v`, until `LeaderCanFinish` arrives (`ratchet_manager.rs:1623-1797`). A lost
  `LeaderCanFinish`, or a one-sided error, leaves the ends a version apart until
  `abandoned_rounds` is noticed.

Today's server accepts a proof under any of the 32 held versions. v3 narrows that. Each challenge
records the server version `L_e` it was issued at, and a proof naming epoch `e` at version `v`
opens only if all of the following hold:

- `e` is current, or is the previous epoch while still unacknowledged (§3);
- `L_e ≤ v ≤ L + 1`;
- `v` is held.

A link a resume's answer gave is issued at the version that resume was sealed under when the server
is ahead of it: its client proved no later one. A client never seals under a version older than its
link's: a rekey's link can be read before that rekey concludes at the client.

Because the challenge rotates whenever `L` moves, this is in practice `{L-1, L, L+1}`. That is
"latest" plus exactly the one-version disagreement a rekey in flight creates. Accepting only the
exact latest would refuse honest resumes during every rekey round, so it is not proposed (Q3). The
existing `RekeyAbandoned` refusal stays: a round abandoned on one end cannot be resumed across.

## 7. Client side (item 8)

- **Kept in memory only**, inside the session beside its ratchet, and zeroized on drop:
  - the current and previous challenge;
  - the FN-DSA signing key;
  - the attempt counter (already in `SessionLink`).
- **Never persisted.** A resume needs the live ratchet, and session ratchets are never persisted
  (only the account's static auxiliary ratchet is). A stored challenge would be useless after a
  restart, and it would be one more secret at rest.
- **Lifetime.** A challenge is valid while S holds the session: indefinitely while a path is
  attached, and for `reattach_grace` (300 s) after a drop. It also ends at its rotation, as in §6.
- **Agent restart, or a page reload for an in-page WASM client.** Zero-RTT resumption is gone with
  the ratchet, so the client signs in. The existing chain makes that cheap:
  1. the persisted `ResumeToken` (`client_resume_store.rs`) displaces the server's still-held
     session as `OwnSession`, and `EndedSessions` exempts the login from admission;
  2. the PQ resume credential (`auth::pq::resume`, capped by `PQ_RESUME_MAX_LIFETIME_SECS`)
     skips the account's factors.

  The result is one full handshake, with no user interaction.

## 8. What `PQ_RESUME_MAX_LIFETIME_SECS` is, and why not unify

It is the lifetime cap of the **PQ resume credential** (`citadel_user::auth::pq::resume`). That
credential is an account-level grant: an ML-KEM-1024 device key plus a server MAC. With it, a
device **signs in again without its factors**. It creates a **new session**, with a fresh KEM
handshake and a fresh ratchet. This design instead keeps the **same session**: the same ratchet,
journal and queues, with no handshake at all. Their lifetimes, threat models and stored state
differ: the credential is stateless on the server and lives for days, while the challenge is held
in memory for minutes. Unifying them would give one of the two the wrong lifetime. They chain
instead: v3 resume, then on refusal sign-in with the resume credential and `ResumeToken`, then a
full sign-in. The repo now has four things called "resume" (Q8 proposes names).
