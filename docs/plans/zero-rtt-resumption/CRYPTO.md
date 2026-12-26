# Crypto: the answer function and the signature (items 4, 5)

The design uses post-quantum primitives only, all already in the tree:

- the session's ratchet AEAD (keys from ML-KEM);
- SHA3-256 for hashing (`sha3`, as `session_resume_store` uses);
- FN-DSA-512 (`fn-dsa`, already a dependency of `citadel_pqcrypto`).

No classical primitive is added.

## 1. Does the wrapping multiply add anything? (item 4)

Nothing, for security. Here is why:

- The challenge `(a, b)` only ever travels sealed inside the session. Anyone who can read it can
  also compute `a·b mod 2^128`, so the answer is no more secret than the challenge.
- The proof's strength rests entirely on the AEAD under the ratchet, plus the signature if kept.
  The answer only needs to be unpredictable to someone without the session keys. `(a, b)` already
  gives 256 bits of that.
- The multiply makes the answer weaker, not stronger:
  - It maps 256 bits down to 128.
  - The result is not uniform: three products in four are even, and the entropy is about
    127.7 bits. A brute-force count for moduli 2^4..2^12 gives a deficit converging to 0.2885 bits.
  - None of this is exploitable here, because the answer is hashed and then sealed. But it shows
    the step does not help.

**Recommendation.** Hash the challenge itself, with domain separation, and include the
multiply only because the owner asked for it. Including it costs one 128-bit multiply and
16 bytes of hash input:

```
answer = SHA3-256("citadel/resume/v3/answer" ‖ a ‖ b ‖ wrapping_mul(a, b))
```

`a` and `b` are both hashed, so keeping the product loses nothing. Dropping it changes nothing
either (Q4).

The rest of the binding — the session token, the binding fields, the `path_nonce`, and the
server identity — goes into the outer transcript hash (DESIGN.md §3), not into `answer`. That
way `answer` depends on the challenge alone, so a test vector for it stays simple.

**The challenge is still worth keeping, even without the multiply:**

- it gives a server-chosen nonce whose use is explicitly single;
- the server can revoke resumability by rotating it or withholding it;
- recency then does not rest only on the client's attempt counter.

## 2. The signature (item 5)

### Availability

| Fact | Detail |
|---|---|
| Crate | `fn-dsa` by T. Pornin (github.com/pornin/rust-fn-dsa), Unlicense, pure Rust. Its only runtime dependency is `zeroize`. |
| Already in the tree | `citadel-protocol/Cargo.toml:217` pins `fn-dsa = "0.3.0"`. `citadel_pqcrypto` uses it for `SigAlgorithm::FnDsa512` (`lib.rs:155-189`, `prepared_sig.rs`). It is not optional, so every wasm32 build, the browser client and the DO server, already compiles it. |
| Latest | 0.4.0 (2026-07-22). The README says it is not the real FN-DSA. FIPS 206 is unpublished, 0.4.0 was re-cut to a "best guess" of the draft, and "backward compatibility will NOT be maintained" until 1.0. **0.3.0 and 0.4.0 signatures are not interchangeable.** |
| Floating point | Signing uses native `f64` only on x86_64 and aarch64 (SSE2/NEON). Everywhere else, wasm32 included, it emulates IEEE-754 with integer code. Keygen and verify are integer-only. |
| Constant time | The README calls it best-effort and warns that a JIT, wasm included, may undo it. That matters only where signing happens. Signing is on the client (a native agent on x86_64/aarch64, or a browser for in-page clients). The server only verifies, and verifying involves no secret. |
| Sizes (FN-DSA-512) | signing key 1345 B, verifying key 897 B, signature 666 B; NIST level I |
| Speed (README, i5-8259U) | keygen about 8.9 M cycles (about 3 ms), sign about 1.1 M cycles (about 0.4 ms), verify about 63 k cycles (about 20 µs) |

On wasm, expect several times those costs: keygen in tens of ms in a browser, and verify around
0.1 ms in a DO. Keygen runs once per session, off the critical path (DESIGN.md §3). Verify
runs once per resume, after the AEAD check.

### Which key signs

Citadel holds no signing key that fits:

- **Account and device keys.** `AccountSigningKey` and device keys are ML-DSA-65, held
  client-side only. "The server never holds one." The server knows only digests and certificates
  of them. Using them would mean sending a 1952 B key plus a certificate with each resume, or
  registering them, and they are long-lived identity keys that "sign nothing else" by rule.
- **The ratchet's own signature keys.** `PostQuantumMetaSig` is per ratchet version and holds the
  remote verifying key. But it exists only in `MixedAsymmetric` mode, it is `pub(crate)` inside
  `citadel_pqcrypto`, and production runs `SigAlgorithm::None` (`citadel-internal-service-types`
  lib.rs:3276). Turning it on would make every rekey draw and sign a key on the server too, which
  breaks "servers verify, clients compute".

**Proposal: a per-session resume key.**

- The client draws an FN-DSA-512 keypair after it connects, and registers the 897 B verifying key
  in a sealed `RESUME_KEY` frame.
- The server keeps the key in the session and verifies only.
- The signing key lives beside the ratchet in client memory. It is never persisted, and it ends
  with the session.
- Because the key is ephemeral, the pre-standard status of `fn-dsa` costs little. If a client and
  server end up on different `fn-dsa` revisions, their resumes are refused as `SchemeMismatch`
  (cheaply, by scheme id), and the client signs in instead. No stored key is ever stranded.
  The scheme id names the crate revision: `FnDsa512Pornin03`, `FnDsa512Pornin04`, and so on.

### Is AEAD plus a signature redundant?

Partly. It is honest to call the signature defence in depth.

| Attacker holds | AEAD proof alone | Proof plus signature |
|---|---|---|
| nothing (an observer) | refused | refused |
| the client's process memory (ratchet and signing key together) | can resume | **can resume**: the signature adds nothing |
| the **server's** session state (ratchet, challenge) from a DO snapshot, a log leak or a debug dump | **can resume**, and takes over the server side of the client's session | **refused**: the server holds only the verifying key |
| a break of the AEAD or ratchet KDF, but not of the lattice signature | can resume | refused (algorithm diversity) |

Rows 3 and 4 are the case for it: "servers verify, clients compute" applied to resumption.

The cost for FN-DSA-512:

| | Bytes | When |
|---|---|---|
| verifying key upload | +897 | once per session |
| resume frame | +666 (about 230 B without it, about 900 B with it; both fit `MAX_FIRST_FRAME_LEN` 4096 and one ~1200 B datagram) | per resume |
| server memory | +897 | per session held |

CPU: one keygen per session on the client, one sign per resume on the client, and one verify
per resume on the server.

The alternatives are both FIPS-final:

- **ML-DSA-44:** verifying key 1312 B, signature 2420 B. The frame grows to about 2.7 KB.
- **ML-DSA-65:** already used everywhere in the tree. Verifying key 1952 B, signature 3309 B.
  The frame grows to about 3.6 KB, close to the 4096 first-frame cap.

FN-DSA-512 is the smallest by a wide margin. That justifies its pre-standard status here, where
keys never outlive a session (Q5, Q6).

### Signing order and what is signed

```
proof = seal_v( SHA3-256("citadel/resume/v3" ‖ server_id ‖ enc(binding) ‖ token ‖ answer) )
sig   = Sign(sk, "citadel/resume/v3/sig" ‖ enc(binding) ‖ proof)
```

- **Encrypt-then-sign over the ciphertext and the plaintext binding.** The signature covers
  every byte the server acts on. The proof does not depend on the signature, so the server can
  open the AEAD first (cheap) and verify only if the AEAD opens. A flood of junk therefore costs
  AEAD time, not signature-verify time.
- **`server_id`**, in code the responder id (`link::ResponderId`), is the digest of the
  responder's long-term ML-DSA-65 identity key: for C2S, the server key (the tenant's, which
  every DO holds; a native server's from `--init-server-key`), required on every managed server
  with no fallback (owner, 2026-12-18); for P2P, the peer's pinned account identity key. It is in
  the transcript so a code made for one responder cannot open at another that happens to hold the
  same CID (Q7).
- **`enc(binding)`** is the canonical SyncIO encoding of every binding field. That closes F1.
- **The signature is pure FN-DSA** (`DOMAIN_NONE`, `HASH_ID_RAW`) over the domain-tagged bytes.
  The domain tag is in the message, not in an FN-DSA context, so it is the same under every
  scheme listed above.

## 3. The challenge chain (owner decision, 2026-12-18)

> "When a 0-RTT credential is successfully used, the new one is regenerated, ratcheting off the
> previous challenge."

Challenges therefore form a chain: each one is derived from the one before it, not drawn
independently. Rule:

```
c_0     = (a, b) from the CSPRNG, issued sealed in the connect SUCCESS   (as before)
c_{n+1} = SHA3-256( "citadel/resume/chain/v1"
                    ‖ u64be(n+1) ‖ u32be(v)
                    ‖ c_n                       (32 B: a ‖ b)
                    ‖ r_{n+1}                   (32 B, fresh from the server's CSPRNG)
                    ‖ s_v )                     (32 B, the ratchet secret at version v)
(a, b)_{n+1} = the two 16-byte halves of c_{n+1}
```

- **`r_{n+1}`** is drawn by the server. It is delivered sealed, and only `r` travels, never
  `c_{n+1}`:
  - after a resume, inside `Resumed`, on the new connection;
  - after a rekey, inside `RESUME_CHALLENGE`.
- **`v`** is the ratchet version the frame carrying `r_{n+1}` is sealed under. Both ends know it
  from the frame's header.
- **`s_v`** is a secret both ends derive from ratchet version `v`. No such API exists today: the
  ratchet KDF chain is `pub(crate)` inside `citadel_pqcrypto`. v3 therefore adds one exporter,
  `Ratchet::export_secret(label, context) -> [u8; 32]`. It is HKDF-SHA3-256 over version `v`'s
  shared key material, the same on both ends whichever one is Alice, under the label
  `"citadel/resume/chain/v1"`. It exports and never encrypts, so it cannot collide with any
  message key.
- **Same rule at a rekey.** The rotation of DESIGN.md §5 and Q11 is the same derivation with
  `n+1`. One chain covers both triggers, so `n` counts links, not resumes.
- **`n` is in what is sealed and signed.** `ResumeBinding.epoch` is the chain index `n`, so it
  sits in the transcript the proof seals and in the bytes the FN-DSA signature covers
  (§2, "Signing order").
- **The server keeps two links at most:**
  - the current link `c_n`;
  - the previous link `c_{n-1}`, only until the client acknowledges `r_n` (Q11). Commit-on-confirm
    counts as acknowledgement after a resume. After a rekey, the journal ACK passing the
    `RESUME_CHALLENGE` frame does.

  A proof over any older link, or over `c_{n-1}` once retired, counts as reuse, and the Q10
  theft handling applies: the session ends and the device's PQ resume credential is revoked. The
  server needs no history to judge this. A proof names its `n`, and any `n` below the current or
  previous link is old, provided the proof opens and verifies. A proof that does not open is a
  plain refusal and never counts as theft, because anyone can claim an index.

### What the chain buys, and what it does not

- **Unpredictable to a thief who saw one link.** Suppose a thief learned `c_n` (a log, a crash
  dump, a one-time read of client memory). To compute `c_{n+1}` they also need:
  - `r_{n+1}`, which only ever travels sealed under version `v`;
  - `s_v`, which only an end holding ratchet version `v` can derive.

  So knowing a link gives nothing about later links unless the thief also keeps the live
  ratchet, and then they hold the session anyway (THREATS.md R2).
- **Clones fall behind detectably.** A clone that stops tracking the session's frames misses
  `r_{n+1}`. It is left holding only links that turn into reuse once the real client advances.
  That is the stale-clone detection of DESIGN.md §5, now tied to the chain.
- **No new trust in the server's RNG.** The server's randomness mixes with the client-shared
  ratchet secret, so a weak `r` alone does not make the chain predictable to an outsider.
- **Cost:** one SHA3-256 and one exporter derivation per link on each end, and 32 B on the wire
  where the design used to send 32 B of fresh `(a, b)`. The design is otherwise unchanged.
