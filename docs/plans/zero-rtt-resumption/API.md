# Reattach v3: the core's API

For whoever builds on the v3 core (P2P, direct and relayed, on `feat/reattach-v3-p2p`). The core
is `citadel_proto/src/proto/link/reattach/v3/`. Everything named here is `pub(crate)` and stable:
it changes only by appending (enum variants, optional fields), never by reordering or renaming.
C2S is the first user; its glue is listed last, as the model a P2P lane follows.

## The link

| Item | File | What it is |
|---|---|---|
| `LinkName` | `wire.rs` | The key a responder holds a resumable link by, and the binding's first field. `C2s { cid, device }` today; **a P2P variant is appended** (never reordered). `c2s()` maps back to a session key; add an accessor per variant. |
| `ResponderId` | `link/server_id.rs` | Digest of the responder's long-term ML-DSA-65 identity key (`ServerId` is its C2S alias). C2S: the server key. P2P: the peer's pinned account identity key (`peer::kex_auth`, `P2pKexIdentity`). Derive it as `citadel_identity::server_id` does (`SHA3-256("citadel-identity-fp-v1" ‖ 0 ‖ pk)`); move that derivation to a crate both can reach rather than copy it. |
| `ResumeToken` | `session_resume.rs` | Issued per link at its creation; bound into every proof. |
| `random_bytes::<N>()` | `session_resume.rs` | The one CSPRNG helper (tokens, challenges, nonces). |

## The chain (`chain.rs`)

- `Challenge([u8; 32])`; `answer()` is what a proof seals.
- `next(n + 1, v, r, s_v)`, `next_under(n + 1, r, ratchet)`, `exported(ratchet)` (= `s_v`). Both
  ends derive link `n + 1` from link `n`, the responder's fresh `r` (delivered sealed under
  version `v`) and `s_v`. Nothing in it is C2S-specific: run it over the P2P ratchet.

## Wire (`wire.rs`, `answer.rs`, `frame.rs`)

- `ResumeBinding { link, epoch, attempt, mode, ratchet_version, path_nonce, transport_binding,
  received, resend_floor, sent, rekey_abandoned, resend_from, sig_scheme }`; `Resume { binding,
  proof, sig }`. `transport_binding` is the optional exporter; the binding is complete without it.
- `ResumeAnswer::{Resumed(sealed), Refused(ResumeRefusal)}`; `Resumed { attempt, path_nonce,
  latest_version, received, confirm_nonce, next_r }`, sealed by `seal_resumed`, opened by
  `open_resumed` (which checks the echoes). `seal_confirm` / `open_confirm` / `confirm_digest`.
- `ResumeRefusal` is `reattach::ReattachRefusal` (v2's refusals with v3's appended).
- `frame.rs`: `MAGIC_V3`, `encode_resume` / `decode_resume`, `encode_answer` / `decode_answer`,
  `encode_confirm` / `read_confirm`. Any transport that carries length-prefixed frames carries
  these (TCP, TLS, QUIC, WebSocket, WebTransport, a relayed channel).
- `ResumptionChallenge { c0 }` is how a link's first challenge is issued (C2S: in the sealed
  SUCCESS). `ResumeKey { scheme, verifying }` is what `RESUME_KEY` carries (`key.rs`).

## Proof and signature (`transcript.rs`)

`seal_proof(ratchet, responder, binding, token, link)`, `proof_opens(.., Option<&Challenge>, proof)`,
`generate(scheme)`, `sign(signing, binding, proof)`, `verifies(key, binding, proof, sig)`. For a
relayed P2P link, seal under the **P2P** ratchet: the server routes the frame but cannot open,
forge or move it, because the responder id, link name and token it binds are the peers'.

## The responder's rule (`admission.rs`, `admit.rs`, `bucket.rs`)

`ResumeHolds::new(grace, rate)` (C2S: `of_node(&ManagedLinks)`; the rate is the link policy's
required `resume: ResumePolicy`). Per link: `issue(link, token, c0, latest, now)`,
`register_key(link, token, key)` (once), `has_key` (locks the link to v3),
`rotate(link, token, latest, derive: FnOnce(n, &c_n) -> c_{n+1})` (returns `None`, issuing
nothing, while the previous link is unacknowledged; WIRE.md §4), `acknowledged(link, token, n)`,
`dropped`, `release`, `refusals`, `current`. A resume:
`admit(frame, now, &mut impl LinkKeys, prepare) -> Result<n, ResumeRefusal>` (cheap checks, then
AEAD, then signature; nothing consumed), then `commit(link, attempt, confirm_digest)` on the
confirmation, or `abandon(link, attempt)`. `TheftSuspected` removes the link; the caller ends it
and revokes. `LinkKeys` is the only thing a link type implements: `latest`, `holds(v)`,
`opens(Option<&Challenge>)`, `verifies(&ResumeKey)`. `prepare` returns `None` when the keys
cannot extend the chain (refused `OutsideWindow`).

## Theft (`theft.rs`)

`TheftRecorder` (the SBIO port; `AccountManager` implements it), `revocation`, `revoke`. C2S
revokes the device's PQ resume credential, or marks it for full factors. `stolen(recorder, sink,
cid, device, credential)` is the whole response, in order: `TheftSink::end` (the link ends),
the revocation, then `TheftSink::report(ResumeTheftSuspected)`. A link type implements
`TheftSink` (C2S: `serve.rs::StolenSession`, which reports to the server's kernel).

## The C2S glue, as the model

| Step | C2S file |
|---|---|
| Issue at link creation | `server.rs::issue_resumption`, called from the connect SUCCESS |
| Resumer takes it up, sends its key | `key.rs::on_success`, `RESUME_KEY` keep-alive; responder `key::received` |
| Resumer's state (memory only) | `client.rs::ClientResume`, on `SessionLink::resume()` |
| Responder answers a path | `admit_session.rs` (a `LinkKeys` over the held session), `serve.rs` |
| Resumer's attempt | `heal.rs::resume_once`; an unsealed refusal costs one path (`HealFailure::RefusedUnsealed`) |
| Rotation on rekey | `rotation.rs`: responder `server_rotates` (from the rekey listener), resumer `client_received` + `RESUME_CHALLENGE_ACK`, responder `server_acknowledged` |
| Drop, end | `server.rs::resume_dropped`, `resume_released` |

End-to-end theft and downgrade tests run on an in-crate rig (`v3/rig.rs`, `#[cfg(test)]`): a
managed server and client on loopback whose session managers the test holds
(`CitadelNode::assemble` then `load`). The "thief" is `heal::resume_frame_over(session, token,
attempt, journal, n, c)`, the client's own keys over a passed link; a P2P lane can reuse the rig
with a peer pair.

P2P differs only in that **both** peers issue a challenge and register a key, so either can
resume: each end runs both halves of the table, keyed by its `LinkName::P2p` variant.
