# Threat model (item 9)

## 1. Assets and parties

**Assets:**
- the session's ratchet state (client memory, server memory);
- the challenge;
- the client's FN-DSA signing key;
- the server's resume verifying key;
- the "pipe": which connection the server writes the session to.

**Parties, in order of capability:**
1. an off-path party;
2. a passive observer outside TLS;
3. a TLS terminator on the path: Cloudflare in front of the DO, the WT relay edge, or anyone at
   all on a raw-TCP listener, who reads and replays the frames, which are still Citadel-sealed;
4. a thief of client memory;
5. a thief of server session state;
6. a malicious server. It already holds the session, so it is out of scope.

## 2. The cheap-reject order (DoS)

The server runs these checks in order and stops at the first that fails. Each check costs no more
than the one after it.

1. **Frame.** Read `MAGIC_V3` and a length of at most 4096 under the login deadline. This is
   already in place (`run_inbound`).
2. **Per source.** Token bucket by source IP. Behind the edge, use `x-citadel-edge-client-ip`,
   honoured only together with the edge's `x-citadel-edge-secret`. Behind Cloudflare, use
   `CF-Connecting-IP`. Refuse with `RateLimited`.
3. **Session lookup.** Look up `(cid, device)` in the session map, O(1). Refuse with `NotHeld`.
   v2 instead tried every device by trial decryption.
4. **Per session.** Token bucket per `(cid, device)`. It is a required `LinkPolicy` field with no
   default in code (PCND). The proposed production value, set in `PRODUCTION_LINK_POLICY`, is 8
   attempts per minute. At most one tentative
   path per session, so a newer attempt replaces it.
5. **Pure comparisons:** grace, `attempt > last`, epoch known, version window, scheme, and
   `transport_binding` when phase 2 is on.
6. **AEAD open** under the held ratchet at `v`, then a constant-time compare with the expected
   transcript.
7. **FN-DSA verify.** This is the only step costing roughly 0.1 ms. An attacker reaches it only
   with a proof that opened, which requires the session's keys.
8. **Journal checks:** `server_resumes`.

Every refusal from step 3 onward is counted per session. A session that sees more than N
refusals in a window logs at warn and raises its telemetry counter. It does not end. Ending
would hand a DoS to anyone who knows a CID.

## 3. Threats

| # | Threat | Attacker | Outcome under v3 | Mechanism |
|---|---|---|---|---|
| T1 | Replay of a captured code on the attacker's own connection, to take the pipe | 3 | **Pipe not taken.** The path stays tentative and never commits. In Migrate mode the old path carries all traffic. In Redial mode the server's writes reach the attacker, who cannot read them, and are resent from C's real count on C's next attempt. Where an exporter exists (phase 2), the replay is refused at step 5. | commit-on-confirm, `confirm_nonce` sealed on the new path; `path_nonce`; `transport_binding` |
| T2 | Exact replay of a committed code | 2, 3 | Refused `StaleAttempt` with no alarm, because an observer could have captured the code. | monotonic `attempt`, consumed epoch |
| T3 | Replay of a code whose path was never confirmed | 3 | It is either the same attempt (`StaleAttempt`) or replaces the tentative path, which still cannot commit. | as T1 |
| T4 | Tampering with the binding counts in transit (finding F1), causing silent frame loss | 3 | Refused `ProofInvalid`. | whole binding in the sealed transcript and under the signature |
| T5 | Tampering with or forging the answer (finding F2) | 3 | A forged `Resumed` cannot be made, because it is sealed and echoes `attempt` and `path_nonce`. A forged unsealed `Refused` costs the client one path. The client tries another, or signs in with its `ResumeToken`, which displaces its own held session. This is the same as dropping, and the session's data is not exposed. | sealed `Resumed`; refusals taken as path failure |
| T6 | Theft of client memory (ratchet and signing key) | 4 | **Can resume**, as it can already read and write the session. A clone that later presents a consumed epoch is caught and the session ends (`TheftSuspected`). A clone holding the current challenge cannot be told apart from the client. | prevention is out of scope; detection is best-effort |
| T7 | Theft of the ratchet state only (a bug that leaks the ratchet but not the key) | 4, 5 | With the signature: refused. Without it: can resume. | FN-DSA, defence in depth (CRYPTO.md §2) |
| T8 | Theft of server session state (a DO dump or log) | 5 | With the signature: refused, because the server holds only the verifying key. Without it: the attacker can take over the server side. | "servers verify, clients compute" |
| T9 | Theft of the challenge alone (a log, a crash dump) | any | Useless. A proof also needs the ratchet key at a version inside the window, and the signing key. | AEAD, signature |
| T10 | Misrouted connection category: the owner's "accidental resumption". Examples: another tenant's DO, another device of the account, a P2P vconn, a v2 frame on a v3 session, a different server with the same CID. | none (a bug) | The proof fails to open, and is refused before any state change. | domain tags `citadel/resume/v3`; `server_id`, `cid`, `device` and `epoch` in the transcript; DO routing by slug; magic per version; downgrade rule (WIRE.md §6) |
| T11 | Downgrade to v2, or to a weaker signature scheme | 3 | Refused on a v3 session. | `resume_scheme` recorded at issue; challenge sealed in the SUCCESS |
| T12 | Stale-version keys: a proof under an old retained ratchet version whose key leaked | 4, 5 | Refused `OutsideWindow`. v2 accepted all 32 held versions. | window `{L-1, L, L+1}` tied to the epoch |
| T13 | Spam of resume attempts against a known CID | 1, 2 | Refused at steps 2 to 5. The signature is never verified, and the session is not ended. | cheap-reject order, buckets |
| T14 | Spam of tentative paths to exhaust a DO's sockets | 1 | At most one tentative path per session. The source bucket and the login deadline close the rest. | §2 |
| T15 | A second, honest resume racing the first (a double tap, or a client bug) | none | The higher attempt wins, and the lower one is `StaleAttempt`. Only a commit consumes. | `attempt`, single tentative |
| T16 | Cross-session confusion between two accounts in one agent | none | Each session has its own CID, device, challenge and key, and its own path. | per-session state |
| T17 | An FN-DSA crate revision mismatch after an update | none | `SchemeMismatch` at step 5. The client signs in. No stored key is stranded, because the key is per session. | scheme id names the crate revision |
| T18 | Timing side channel in signing (wasm JIT, float emulation) | 2 | Signing happens only on the client. The server's verify uses public inputs. Exposure is limited to the browser client's per-session key, which is ephemeral. | per-session key |

## 4. Residual risks, stated plainly

- **R1.** A TLS terminator on the path can deny service by diverting or dropping, as it always
  could. v3 makes a diversion no worse than a drop. An exporter, available on native paths only,
  turns a diversion into a cheap refusal. No production path (agent to DO through Cloudflare)
  has an end-to-end exporter.
- **R2.** A thief of live client memory owns the session. Theft detection catches only stale
  clones.
- **R3.** `fn-dsa` is pre-standard. Its scheme id contains the risk to a fallback to sign-in, but
  a cryptanalytic surprise in a draft revision would leave T7 and T8 to the AEAD alone, which is
  v2's level.
- **R4.** An unsealed `NotHeld` can be forged to force a fresh sign-in. That costs one
  handshake, with no user interaction, and exposes nothing.
