# Reattach v3 for peer-to-peer links

Status: built on `feat/reattach-v3-p2p` (protocol 0.12.16, unreleased; 0.12.15 shipped C2S v3
without any of this), names as in
API.md. Extends
DESIGN.md through SWAP.md to P2P; everything not restated here carries over unchanged.

## 1. What exists, and the gap

A P2P link is a **virtual connection** (vconn): one P2P ratchet per pair, keyed by the connection
id both ends agreed in their signed key exchange (`peer::p2p_seal_binding`, `peer::kex_auth`). It
runs over one **route** at a time: the server relay (always present while both C2S sessions are),
a direct QUIC route, or a TURN route.

| Event | Today (file) | Gap |
|---|---|---|
| C2S stream drops, server holds the session, client reattaches | vconns and relay entries survive; relayed frames wait in the held session's queue (`link/reattach/serve.rs`, `link/swap.rs`) | none |
| Direct route dies | falls back to the relay, resealing unacked messages (`link/p2p/stream_end.rs`, `peer/link_journal.rs`, formerly the `direct_journal` module) | messages only (GROUP_HEADER_ACK); other frame kinds can be lost; no count-exact cutover |
| Direct ↔ TURN | make-before-break, bound by certificate names over the sealed coordination stream (`link/p2p/moves.rs`, `peer/quic_binding.rs`) | one relayed round trip per move to bind; QUIC only |
| Relay → direct after a punch | attach by `quic_binding`, journal resend | same as above |
| Either end's C2S **session** ends (grace expiry, `NotHeld`, re-sign-in) | server tears down both relay entries and signals `Disconnect`; the peer ends the vconn and keeps the ratchet only for `STALE_P2P_RATCHET_TTL` (`session_manager.rs:1170-1262`, `state_container/vconn_end.rs`) | the whole P2P link is lost: a fresh signed KEX (PeerConnect) on every C2S re-sign-in |
| Relayed P2P frames across a session end | per-hop C2S journal only | frames queued on the server hop are lost |

v3-P2P makes the **vconn** the resumable unit, with its routes as paths, exactly as a C2S session
is the unit and its streams the paths. No second mechanism: the C2S core (`reattach/v3`:
`chain`, `admission`, `bucket`, `theft`, `transcript`) is reused through a link-agnostic key.

## 2. Roles: each end issues, each end resumes

A P2P link has two independent chains, one per direction:

- **A issues to B**: A holds B's resume verifying key and the chain `c^{A→B}_n`; B holds that
  chain and its own FN-DSA-512 signing key. B resumes *at* A with it.
- **B issues to A**: the mirror image.

So either end can open a new path. Each end runs the C2S server's admission rule for the peer's
resumes (`ResumeHolds`, keyed by the link) and the C2S client's state for its own
(`ClientResume`). Both chains rotate on every P2P rekey and on every committed resume of their
direction. A simultaneous resume from both ends is settled by the existing tie-break
(`pair_role::leads`): the leading end's attempt is admitted, the other's is answered `Crossed`
(a new refusal, no state change), and the loser waits for the winner's path.

**Responder identity.** The issuer's `ResponderId` is the digest of its account's ML-DSA-65
identity key, the one that signs P2P key exchanges and that each peer pins (`kex_auth`,
`PeerKexIdentity::Signed.identity_key`): `ResponderId::of_identity_key`, the same
`SHA3-256("citadel-identity-fp-v1" ‖ 0 ‖ pk)` the server's id and every fingerprint use. That
derivation now lives once, in `citadel_identity_digest`, which `citadel-identity` and
`citadel_proto` both depend on. A certified device speaks for that identity, so the id is the
identity's, not the device's; the device is pinned by the connection id (one vconn, one device
pair).

## 3. Issue, rotate, resume, commit

**Issue.** When a signed P2P KEX completes and both stages name ≥ 0.12.16 (`P2P_RESUME_SINCE`), each end sends one
sealed (P2P ratchet) `P2pResumeOffer { c0, token, key: ResumeKey }` on the vconn: the first link
of the chain it issues, the `ResumeToken` it holds that chain under, and its own verifying key for
the chain it will resume by. Until both offers are counted, neither end offers v3 and the pair
behaves as today.

**Binding, proof, signature: the core's.** `ResumeBinding` and `transcript` unchanged; only the
link it names is new, the appended `LinkName::P2p { initiator, responder, connection, resumer:
Side }`: the KEX's own ids and the end presenting the proof (`Side`, not a CID: two devices of one
account share one). So the proof is `seal_v^{P2P}(SHA3("citadel/resume/v3" ‖ responder_id ‖
enc(binding) ‖ token ‖ answer))`, under the **P2P** ratchet, whose keys already derive from the
link's ids: it opens on no other pair, connection or direction. The route and transport are not
in the binding: a proof is valid on whatever path carries it, once.

**The chain's `s_v` is the pair export.** Each end's P2P ratchet carries its own CID, and
`export_secret` salts with it, so the two ends of a P2P ratchet export *different* secrets (found
by the real-exchange tests). The chain uses `Ratchet::export_pair_secret`, the same HKDF without
the CID, with the link's ids as context (`chain::exported_for_pair`). C2S is unchanged.

**Admit, commit, rotate.** Identical to DESIGN.md §3, §5, §6 and CRYPTO.md §3, run by the issuer:
cheap rejects first, window `{L-1, L, L+1}` of the P2P ratchet, sealed `Resumed { echo,
confirm_nonce, next_r, received }`, commit only on the new path's sealed `RESUME_CONFIRM`, chain
`c_{n+1} = KDF(c_n, r_{n+1}, s_v)` with `s_v` the pair export of version `v`. Rotation at each
P2P rekey rides a sealed `P2P_RESUME_CHALLENGE { epoch, r }`.

## 4. Relayed: the proof is end to end, the server only routes

A relayed resume is a P2P frame like any other: header in the clear for routing, body sealed
under the P2P ratchet. The server can read the binding (it is plaintext beside the proof) but:

| Relay does | Result | Why |
|---|---|---|
| alters any binding byte (counts, epoch, mode, nonce, link) | `ProofInvalid` | binding is under the sealed digest and the signature |
| alters the proof or signature | `ProofInvalid` | AEAD tag / FN-DSA verify |
| replays it onto another pair, or another connection of the pair | does not open | P2P keys bound to the connection id; `link` in the digest |
| replays it in the other direction (to the resumer) | `NotHeld` | the resumer issued a different chain; `resumer` in the digest |
| replays it after commit | `StaleAttempt`, no alarm | consumed link, committed digest |
| replays it before commit on a path of its own | tentative only, never commits | `confirm_nonce` sealed on the new path (commit-on-confirm) |
| forges a `Resumed` or `Refused` | ignored / costs one path | `Resumed` sealed and echoes `attempt`, `path_nonce` |
| drops it | the resumer retries or falls back to a fresh KEX | as today |

Tested explicitly (§8, R1–R6) with a malicious relay hook in the test server.

## 5. The swap: moving a link between routes is a resume

Every route change is a v3 resume of the vconn, run by whichever end opens the new route:

| Move | Mode | First frame on the new route |
|---|---|---|
| Relay → Direct (punch succeeded): **stable first, then upgrade** | Migrate | `P2pResume`, then `CUTOVER` on the relay route |
| Direct → TURN, TURN → Direct, QUIC → TCP | Migrate | same |
| Direct → Relay (direct path died) | Redial | `P2pResume` on the relay route, then resends from `resend_from` |
| Vconn lost with a C2S session (re-sign-in, `NotHeld`) | Redial, relayed | §6 |

- **Transport-agnostic.** The proof is in-band on the new route, so binding needs no certificate
  exchange over the coordination stream: TCP, QUIC, WebRTC and the relay all bind the same way.
  On QUIC routes (direct and TURN: TURN relays UDP, QUIC stays end to end)
  `transport_binding = export_keying_material("EXPORTER-citadel-resume-p2p-v3", link ‖ resumer,
  32)` is set and compared before any AEAD (phase 1 for P2P, unlike C2S). `quic_binding` stays
  for pairs below 0.12.16.
- **Counts.** CUTOVER/REWIND need per-direction frame counts across routes. v3 pairs replace the
  message-only `direct_journal` with a per-vconn `LinkLedger` (`link/journal`, the C2S journal's
  type), counting every sealed P2P frame whatever route carries it. `CUTOVER { sent }`,
  `REWIND { after }`, `REWIND_MARK` are the SWAP.md frames, sealed under the P2P ratchet.
  No loss, no duplicate, frame-boundary atomic, exactly as SWAP.md §2.
- **Media** datagrams in flight at cutover are lost, which their class allows (unchanged).

## 6. Relayed resume across a C2S session replacement

1. **Hold, not end.** When the server signals `Disconnect` for a peer whose vconn is v3-resumable,
   the surviving end parks the vconn for `reattach_grace` (ratchet, ledger, both chains) instead
   of ending it, and reports nothing to the kernel until the grace ends (as a held C2S session).
   Only an **involuntary** end parks (grace expiry, `NotHeld`, displacement by the same device's
   new sign-in: `a_displaced_session_parks_its_links`, whose peer parks with its server's clock
   never moved). A logout, a peer `Disconnect`, a deregister or a revoked device never parks: the
   server's `Disconnect` signal carries which it was, and an unflagged one ends the vconn.
2. **Carry.** On the resigning end, a session ending with resumable vconns hands them to the
   node's `ParkedLinks` (memory only, zeroized, `reattach_grace` TTL). A new session of the same
   CID and device adopts them. A carried vconn keeps nothing bound to the session it leaves: its
   direct route, warm standby, probe link and route disconnect reporter are dropped at the carry
   (`vconn_park::detach_routes`). Their tasks hold that session; kept, they kept it alive, so its
   end was never reported and the application never signed in again (found by looping the cut
   test under load: every failure was a pair that had gone direct;
   `a_link_carried_off_a_live_direct_route_resumes_and_loses_nothing`). What the direct route had
   not delivered is journaled and re-sent after the relayed resume. The path work of both ends
   ends before the resume commits and begins anew after it, on the coordination endpoint of the
   sessions the link is on then (`link::p2p::resumed_path`), so the pair goes direct again and its
   datagram channel comes back (`a_resumed_link_leaves_the_relay_again`).

   **Same node only, by design.** `ParkedLinks` is keyed by the account's CID and lives in the
   node's memory: the per-link chains, ratchets and journal it carries are never written to disk
   (no resumption secret at rest), so only a later session *of the same running node* can
   adopt them. A sign-in from another device, or from this device after its node restarted,
   finds nothing carried: it resumes nothing, the peer's park runs out at its grace and reports
   the one disconnect, and the application connects afresh (a signed KEX). The CID key is enough
   on one node because a node holds one session per account; it is not an identity check (the
   resume is: §3), only where the carried links are found.
3. **Resume.** The new session sends `PeerSignal::P2pResume { resume }` to the peer through the
   server, which checks only what it checks for a PeerConnect (both sessions live, mutual
   registration, posting rate) and routes it. The peer admits it (§3) and answers sealed; the
   server forges the relay route when it relays an answer flagged `accepted` (it can forge routes
   anyway: routing is all it is trusted with). 0 KEX round trips; data rides behind the resume.
4. **Refused or timed out** → today's fresh signed KEX. Each wait has its own bound, never the
   grace:
   - The server refuses to route the resume (the peer has no session that resumes links, or the
     checks of step 3 fail): its `SignalError` names the resume's ticket, and the resuming end's
     wait ends at once (`ParkSlot::refuse`), not at `P2P_STAGE_TIMEOUT`. When the peer has no
     such session yet, the link stays parked for the peer to resume when it returns, at most to
     the end of its grace; otherwise it ends. The application sees its one disconnect (`a_resume_the_server_will_not_route_ends_with_its_grace`).
   - The peer answered but no confirmation arrives: like a C2S resume (`v3::serve`), the
     answered attempt is abandoned at the seal deadline on the parked end's links clock, the
     park is given up there instead of at the grace's end, and the resuming end is told the link
     ended (`a_resume_answered_but_never_confirmed_ends_at_the_seal_deadline`).
   - No answer at all: the resuming end ends the link at `P2P_STAGE_TIMEOUT`.

   **Lost confirmation (decided 2026-12-19, A; owner to review, PQ9).** The resumer advances on the answer; a lost confirmation left the issuer one link behind (`UnknownEpoch`, 2/200 in the park loop after a direct join). P2P issuers only (`ResumeHolds::with_lookahead`; C2S keeps SWAP.md's limitation) admit the next link of the one attempt they answered sealed, for seal deadline + grace, and admitting it commits that attempt as if confirmed: link n is consumed, so a later valid proof over n is theft, as for any consumed link. n+2 stays unknown; a proof over n+1 that fails is refused `UnknownEpoch`, as before (`lost_confirm_tests`).
   Rejected, **C** (advance only on the issuer's sealed acknowledgement): a lost acknowledgement leaves the resumer behind, and its next proof, over consumed n, *is* theft — by honest C2S drops at today's rate, and at will by a relay that drops the ack then the session. **B** (C, plus "try n+1, fall back to n on `UnknownEpoch`"): needs sealed refusals that name the check, a second relayed attempt, and still reads theft if n+1 is refused for any other reason. No ordering of messages removes the split (two generals); A only chooses that the issuer may be behind, and makes that side recoverable.

   **Threat model: a relay can block a resume.** The server carries every step, so a malicious
   or failing relay can drop any of them and the resume does not happen; the cases above bound
   how long either end waits, and the fallback is a fresh connect. Blocking is out of scope by
   design: the relay is already able to deny service by not relaying the link's traffic at all,
   and nothing in reattach v3 tries to make the server deliver. What v3 does guarantee against
   the relay is that it cannot complete, redirect or replay a resume (§8 R1–R7): it can stop the
   link, never take it over.

   **Threats from a peer.** The park mark is the server's alone; a peer that could set it would
   hold the other end parked for a resume nobody presents.

   | Threat | Mitigation | Test |
   |---|---|---|
   | Forged park mark: a peer puts `SessionParked` (or any reason `DisconnectReason::is_server_only`) on its own `Disconnect`, through the server, past it sealed under the pair's keys, or on the negotiation lane | The server drops a server-only reason from every `Disconnect` it rebuilds (`reason::from_peer`), so the peer's end is a plain disconnect; the mark is set only on the server's own park path. A client refuses any signal opened with the pair's keys (no node seals one for its peer), and the lane never records a server-only reason. Peers before 0.12.16 never send the mark and are unaffected | `a_park_mark_a_peer_sends_through_the_server_does_not_park`, `a_signal_a_peer_sends_past_the_server_is_refused`, `a_reason_only_a_server_sets_is_never_taken_from_a_peer` |

## 7. Theft, per device, for P2P (proposal)

A valid proof over a consumed link of the chain an end issued means two holders of the peer's
P2P ratchet and signing key. The issuer then:

1. ends the vconn on every route and sends a sealed `Disconnect { reason: ResumeTheft }`;
2. drops the peer's resume key and both chains, and erases the parked or stale ratchet;
3. emits `NodeResult::ResumeTheftSuspected { link: P2p { peer_cid, connection } }`;
4. **revokes per device, locally**: records `(peer_cid, peer_device)` as resume-revoked. That
   device may connect again only by a fresh **signed** KEX under its identity key (the P2P
   analogue of "sign in with full factors"), and its v3 offers are refused until it has.

Not proposed: reporting the theft to the server to revoke the peer's C2S resume credential. The
server cannot check a P2P proof, so any peer could then revoke another account's credential.

## 8. Tests (negative control for each)

| # | Test | Control |
|---|---|---|
| P1 | each end's proof opens only at its peer, under the real P2P ratchet pair | swap the direction tag out of the digest |
| P2 | `the_p2p_digest_binds_every_binding_field` (proptest, one bit per field) | drop a field from the encoding |
| P3 | issuer id is the identity key's, not the device's | hash the device key |
| R1 | relay alters a count → `ProofInvalid` | build the digest without the binding |
| R2 | relay replays onto another connection of the pair → does not open | leave `connection` out of the P2P key binding |
| R3 | relay replays in the reverse direction → `NotHeld` | key holds by link only, not by resumer |
| R4 | relay replays a committed resume → `StaleAttempt`, no theft | alarm on any consumed link |
| R5 | relay alters the signature → refused | verify the AEAD only |
| R6 | relay forges `Resumed` → ignored | accept an unsealed answer |
| R7 | relay redirects the resumer's proof for one peer to a third peer that holds a parked link with the resumer → refused `NotHeld`, nothing taken: that link's genuine resume still lands, joined by one proof (`a_resume_redirected_to_a_third_peer_is_refused`; the test server holds back the resumer's confirmation to the third peer until the copy has gone, so it arrives while that link is parked) | end the parked link on any refusal |
| S5 | a link carried off a live direct route resumes, nothing lost (`a_link_carried_off_a_live_direct_route_resumes_and_loses_nothing`) | carry the route with the link (`detach_routes` a no-op) |
| D1 | a session displaced by its own device's sign-in parks its peers' links, which resume by proof with the server's clock never moved (`a_displaced_session_parks_its_links`) | displacement leaves `ended_involuntarily` unset |
| W1 | a resume the server will not route stops waiting at once, and its link ends with its grace unless the peer returns (`a_resume_the_server_will_not_route_ends_with_its_grace`) | the `SignalError` never reaches the waiting resume |
| W2 | an answered resume never confirmed ends at the seal deadline on the parked end's clock, and the resuming end is told (`a_resume_answered_but_never_confirmed_ends_at_the_seal_deadline`) | no seal deadline after the answer |
| S1 | relay → direct Migrate: every numbered frame once, in order | switch reader before `CUTOVER` |
| S2 | direct dies mid-traffic → Redial on relay, nothing lost or doubled | drop `resend_from` skip |
| S3 | direct → TURN and QUIC → TCP via the same path | — (S1's control) |
| S4 | resume after a peer's C2S re-sign-in; no PeerConnect KEX runs | end the vconn on `Disconnect` |
| T1 | a clone's proof over a consumed link ends the vconn and revokes the device | stale-attempt instead |
| V1 | a 0.12.15 (C2S-v3-only) peer is sent no offer and no park mark, and its pair stays pre-v3 (`gate`, `seed`, `park` unit tests) | gate on `RESUME_V3_SINCE` |

## 9. Versions and wire

- Its own gate, `P2P_RESUME_SINCE = 0.12.16`, one patch after C2S v3 (`RESUME_V3_SINCE =
  0.12.15`). Release 0.12.15 (agent 0.15.31) shipped C2S v3 without any P2P resumption, so a
  0.12.15 node is treated as a pre-v3 P2P peer. 0.12.16 is the same next patch the C2S swap
  (`SWAP_SINCE`, SWAP.md) gates on. Read from each peer's **signed** KEX version (`kex_version`)
  and, for §6, from the server's version (and, by the server, from each target session's).
  Every check goes through `v3::p2p::gate`: the offers (and with them a route joining by proof
  and the journal on every route), the `SessionParked` mark on a server's `Disconnect`, the
  server routing a `P2pResume`, and a client carrying or adopting parked links. A 0.12.15 peer
  or server is sent none of them, and its pairs behave as before v3.
- New P2P frames are `KEEP_ALIVE` `cmd_aux` values sealed under the P2P ratchet, next free after
  C2S's; a peer below 0.12.16 is never sent one. `PeerSignal::P2pResume` is appended last; a
  server below 0.12.16 is never sent it.
- Protocol 0.12.16 (`PATCH_VERSION = 16`); the agent version moves with the release that ships it.

## 10. Questions, with the recommendation taken

| # | Question | Recommendation (proceeding) |
|---|---|---|
| PQ1 | Unsigned pairs (no identity key)? | No v3-P2P: they behave as today. Resumption needs an issuer identity. |
| PQ2 | Rate limit per issuer? | Per peer link: the node's `LinkPolicy.resume` (8/min). Server: the PeerConnect posting rate for §6. |
| PQ3 | Grace for a parked vconn? | The node's `reattach_grace` (300 s), no new knob. |
| PQ4 | Kernel events while parked? | None until the grace ends; `Disconnect` then, as today. |
| PQ5 | Theft revocation reach? | Local per device (§7); no cross-account report. **Owner to confirm** — it is a security policy, but it only narrows today's behaviour, so work proceeds. |
| PQ6 | Exporter on P2P QUIC now? | Yes: both ends are Citadel nodes, no TLS proxy between them. |
| PQ7 | Crossed simultaneous resumes? | `pair_role::leads` wins; the other is refused `Crossed`. |
| PQ8 | Replace `quic_binding` and `direct_journal`? | For v3 pairs only; keep both for older pairs until the oldest admitted version passes 0.12.16. |
| PQ9 | Lost confirmation (§6.4)? | A: P2P issuers admit the answered attempt's next link for seal deadline + grace. **Owner to review.** |
