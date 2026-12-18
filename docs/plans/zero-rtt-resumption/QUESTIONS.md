# Questions for the owner

Each entry is a place where this design departs from, or adds to, the owner's spec. Each has a
recommended answer.

| # | Spec says / is silent on | Design proposes | Recommendation |
|---|---|---|---|
| Q0 | A new mechanism | Build this as **reattach v3**: extend the existing `link/reattach` (make-before-break, zero-RTT redial), keeping one code path. Reattach already resumes a session on a fresh path without a new login, and is on in production. | Extend reattach; do not add a second mechanism. |
| Q1 | The code is bound to the session, not to the connection | Bind it with a fresh `path_nonce` plus **commit-on-confirm**, always. Add a TLS/QUIC exporter `transport_binding` only where both Citadel ends terminate TLS. No production path has an end-to-end exporter: Cloudflare terminates TLS for the DO, and the WT edge is one hop. | Commit-on-confirm now; the exporter in phase 2, for native servers only. |
| Q2 | The code goes "in the connect request" | Make the code the **first frame of the new path**, where reattach puts it today. The connect request is sealed under a new session's ratchet, after the login handshake, so a field inside it cannot be zero-RTT. | First frame. |
| Q3 | "Latest ratchet version" only | Accept `{L-1, L, L+1}`, tied to the challenge epoch. During every rekey round, one end is a version ahead. "Latest only" would refuse honest resumes in that window. Today's code accepts any of the 32 versions held. | `{L-1, L, L+1}`. |
| Q4 | Answer = wrapping multiply of the two u128s | The multiply adds no security. It maps 256 bits down to about 127.7 bits, and anyone who can read `a` and `b` can compute it. Proposed: `SHA3-256(domain ‖ a ‖ b ‖ wrapping_mul(a,b))`, which keeps the multiply at no cost. Binding goes in the outer transcript. | Keep the multiply inside the hash, as specified. Either way is equally safe. |
| Q5 | An FN-DSA signature appended | Keep it, as defence in depth. It is redundant against theft of client memory. It **does** stop resumes forged from leaked **server** session state, and it adds algorithm diversity. The cost: +666 B per resume, +897 B once per session, and per-session client keygen. The signing key is a new **per-session** key, because no existing key fits. | Keep it, with FN-DSA-512 and a per-session key. |
| Q6 | FN-DSA | `fn-dsa` 0.3.0 is in the tree already and compiles to wasm32. 0.4.0 breaks compatibility, and the crate is pre-standard until FIPS 206. Because keys are per session, a revision mismatch costs only a fallback to sign-in. The scheme id names the crate revision. The FIPS-final alternative, ML-DSA-44, makes the frame about 2.7 KB. | FN-DSA-512 with a revision-tagged scheme id. Move to 0.4.0 or later only together with the server. |
| Q7 | Identity and connection category | The transcript adds domain tags, `server_id` (the tenant's server key digest), `cid`, `device`, `epoch`, `mode`, and the whole binding. This is what prevents the "accidental resumption" across tenants, devices, link kinds and versions. | Accept. |
| Q8 | Naming: "resumption" | The repo already has `ResumeToken` (login displacement), the PQ **resume credential** (`PQ_RESUME_MAX_LIFETIME_SECS`: sign in without factors), and **reattach**. Proposed names: "session resumption (reattach v3)" for this feature, `ResumptionChallenge` for the challenge, and no rename of the existing pieces. | Accept the names; do not unify with the PQ resume credential (DESIGN.md §8). |
| Q9 | Single use | The challenge is consumed on **commit** (the client's confirm), not on admission. Otherwise a lost answer makes the honest retry look like theft. | Consume on commit. |
| Q10 | "Second use should alert or terminate" | Terminate (`TheftSuspected`) only when a **new, valid** proof is presented over a consumed epoch. An exact replay is refused quietly, because an observer could have captured it. Failed proofs never end a session, because that would let anyone who knows a CID force a disconnect. Open: on theft, should the device's PQ resume credential also be revoked, so that the thief cannot sign in again without factors? | Yes to the split rule. Recommend also revoking the resume credential on theft. |
| Q11 | Rotation | Rotate on every rekey **and** after every commit. The previous epoch stays valid until the journal ACK shows the successor arrived. Its value beyond the version window is modest. Its main use is as a server-side handle: withholding the next challenge revokes resumability without ending the session. | Accept. |
| Q12 | "Simple, non-blocking swap" | The swap is a frame-boundary cutover: a `CUTOVER` marker on the old path, a 1-RTT commit with the old path still carrying traffic, a FIN drain, and a `REWIND` recovery if the old path dies mid-cutover. That is the least machinery that guarantees no loss and no duplicate. | Accept. |
| Q13 | Zero RTT | Strictly zero RTT applies to **redial**: the client sends data right behind the code, and the server deduplicates by count. **Migrate** commits after 1 RTT but carries traffic on the old path throughout, so there is no interruption. Transport handshakes (QUIC, TLS) are below Citadel and not counted. | Accept. |
| Q14 | Spec silent: findings in today's code | F1: reattach v2 does not bind its journal counts in the proof. F2: v2's answer is unauthenticated. Both let a TLS terminator cause silent frame loss or duplication. | Fix in v3. Consider a v2 hot-fix that binds the counts (both ends would need the change, so it needs a patch version). |
| Q15 | Spec silent: client storage | The challenge and signing key live in memory only, never persisted, beside the ratchet. After an agent restart, the client signs in again with its stored `ResumeToken` and resume credential. | Accept. |
| Q16 | Spec silent: rate limits | Per-source and per-`(cid, device)` buckets, cheap rejects before any AEAD or signature work, and at most one tentative path per session. The values are a required `LinkPolicy` field, with production set to 8 per minute per session. | Accept; owner to confirm the value. |
| Q17 | Spec silent: versions | `ZERO_RTT_RESUME_SINCE = 0.12.15` (a patch). New magic `citadel-reattac3`. v2 is served to older clients until `OLDEST_PEER_PROTOCOL_VERSION` passes 0.12.15, then deleted. A v3 session refuses v2 (downgrade). | Accept. |

## Owner answers (2026-12-18)

- **Q0 to Q17:** every recommended answer is approved.
- **Q10:** on detected theft, the session ends **and** that device's PQ resume credential is
  revoked, so the thief cannot sign in again without the account's factors.
- **Q14:** F1 and F2 are hot-fixed in today's reattach (v2) for the next release, ahead of v3.
  That work is on branch `fix/reattach-integrity`. Reattach v3 follows as a separate task.
- **Challenge chain (added 2026-12-18):** "When a 0-RTT credential is successfully used, the new
  one is regenerated, ratcheting off the previous challenge."
  - Each challenge is derived from the previous one:
    `c_{n+1} = SHA3-256("citadel/resume/chain/v1" ‖ n+1 ‖ v ‖ c_n ‖ r_{n+1} ‖ s_v)`.
    `r_{n+1}` is fresh server randomness, delivered sealed. `s_v` is a new ratchet exporter's
    secret at version `v`.
  - The same derivation runs at a rekey.
  - The chain index `n` is sealed and signed.
  - The server keeps the current link, plus the previous one until the client acknowledges.
  - A valid proof over any older link is reuse: end the session and revoke the PQ resume
    credential (Q10).
  - Specified in CRYPTO.md §3 and SWAP.md, tested in TESTS.md B7 to B10. It does not change the
    F1/F2 hot-fix.
