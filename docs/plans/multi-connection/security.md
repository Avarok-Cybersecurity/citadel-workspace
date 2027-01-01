# Security

Part of the [0.13 design](README.md). Covers §13. Cryptography stays post-quantum only: ML-KEM
for key exchange and sealing, ML-DSA-65 for signatures.

## Adversaries considered

| Adversary | Holds | Dealt with in |
|---|---|---|
| Network observer or on-path party | Carriers; can drop, delay, replay, reorder | Handshake replay, moves, packet replay. |
| Holder of a leaked bundle | A device's handshake secret | Server signature before any client secret; factor tags; bootstrap. |
| Holder of a copied store | Bundle, device key, replica key, attach secret, mail keys | Attach chain, one live edge per replica, `auth_epoch`, `DeviceRekeyed`. |
| Malicious or compromised server | All server storage and routing; cannot read sealed bodies | Signed frames, the directory's authority rules, typed MACs, heads inside signatures. |
| Hostile account in the tenant | Its own edges | Limits, CPU and memory budgets, wake fairness. |
| Hostile device of an honest account | A certified device key | Append limits; root-only checkpoints; cannot vouch for itself. |

## 13.1 Properties

- **Handshake replay.**
  - A recorded SYN fails freshness after 120 s.
  - Inside the window it hits the nonce table.
  - After a boot it cannot acquire a cookie, because the cookie is part of its associated data.
- **Handshake exhaustion.**
  - Nothing is spent on a SYN that did not open under a listed bundle.
  - The one exception is bootstrap, which has its own cookie-gated budget.
  - Junk naming a victim's CID cannot gate the victim, whose cookie-bearing SYN bypasses the
    failed-open bucket.
- **Server impersonation.** The server signs the transcript before the client sends any
  identifier or capability. The key chain is per deployment, delivered in advance for migrated
  accounts.
- **Man in the middle with a known bundle.** Client tags cover the transcript, key
  confirmation, `ConnectionId` and challenge.
- **Edge keying.** Bundle, fresh KEM, and every proven factor key.
- **Packet replay.** Per-(edge, stream) windows; never-freed opened-stream and stream-0 records.
- **Cross-edge injection.** Per-edge keys, header as associated data, disjoint id namespaces,
  stored direction bit.
- **Moves.** Typed, role-bound MACs over the exact proposal, and a dedicated confirm bound to a
  per-carrier challenge. A malicious server or on-path party can deny a move but cannot
  redirect, duplicate or desynchronise it.
- **Message authenticity.** Every log frame is signed by the sending device inside the seal and
  verified before dedupe. The server cannot forge, pre-empt or substitute a message, edit,
  delete or own-copy.
- **Stolen credential.** `auth_epoch` revokes every credential; `device_ok_epoch` revokes every
  device's standing.
- **Stolen or copied store.**
  - A copy cannot use the workspace before confirming its attach.
  - It cannot hold an edge beside the owner's.
  - Two holders are detected by a divergent attach chain.
  - After a password change the copy holds a refused credential, a bundle that admits only to a
    step-up it cannot complete, a device key that peers reject from the `AuthBump` on, and mail
    keys that open nothing sealed afterwards.
  - This holds against a colluding server for a non-primary device. §13.4 states the case where
    the root itself was copied.
- **Shared signed state.** One chain, one sequencer. Conflicts are resolved by authority. Heads
  are exchanged directly between peers inside signed frames. Freshness is vouched by another
  device or the root. Checkpoints are trusted only from the root.
- **Recovery.** A lost root is a `Reset`, shown as a key change, never a silent park.
- **Server restore.** Detected by incarnation; forward-only state is rebuilt from what clients
  hold.
- **Unauthenticated input.** Nothing received before an edge is keyed is terminal or trusted.
- **Resource exhaustion.** Memory in fixed pools, CPU per account, carriers in two pools
  ([server.md](server.md) §9.3).
- **Loopback.** The installed agent's socket stays loopback-only. Nothing in this design
  publishes, proxies or tunnels it.

### Key separation

Labels, all prefixed `citadel/0.13/`:

- `nonce`
- `c2s/handshake-syn-key`, `c2s/handshake-ack-key`, `c2s/handshake-stale-key`,
  `c2s/handshake-busy-key`
- `c2s/connection-id`, `c2s/edge-psk`, `c2s/transcript`, `c2s/key-confirm`, `c2s/server-auth`,
  `c2s/factor-psk`, `c2s/close-cap`, `c2s/bundle-rotate`, `c2s/bootstrap-transcript`
- `pair/edge-id`, `pair/edge`
- `resume/c2s`, `resume/c2s/propose`, `resume/c2s/accept`, `resume/c2s/refuse`
- `resume/pair`, `resume/pair/propose`, `resume/pair/accept`, `resume/pair/confirm`,
  `resume/pair/half-accept`, `resume/pair/refuse`
- `log/frame-sig`, `log/seal`
- `dir/entry`, `dir/fresh-head`, `dir/rekey-approval`
- `seat/claim`, `seat/possession`

RE-VFS keys still derive from the identity seed, never from a ratchet, so stored files stay
readable across every edge.

## 13.2 Forward secrecy

- **Edges.** Each starts from a fresh KEM and rekeys.
- **Log bodies.** A durable frame exists in the recipient's log, sealed to a mail key.
  - A replica holds an epoch's key until a successor is published, `log_retention` has passed,
    and its cursor has moved on.
  - **The window is `mail_key_rotation + log_retention` for a device that comes online
    regularly. For a device that stays offline, it is as long as it stays offline, up to
    `replica_idle_expiry`** (D14).
  - This is weaker than 0.12 for two online peers. It is the cost of D3.
  - A per-device-pair asynchronous ratchet inside the envelope is not in this batch.
- **Signatures and deniability.** Log frames carry a device signature. A recipient can prove to
  a third party that a device signed a message. 0.12's ratchet-authenticated chat did not give
  that proof. If deniability matters, a pairwise MAC scheme is the later alternative.
- **What records exist.** No storage export is taken. A point-in-time bookmark can restore log
  rows inside the platform's retention.

## 13.3 What others learn

- **The server, newly:** how many nodes and replicas an account runs; each edge's lifetime; the
  coarse `lane` of relayed pair traffic; the pair-edge graph at endpoint granularity; the
  timing, size and class of every durable frame; and when an account changes password, re-keys
  a device or recovers (directory entries).
- **A network observer:** the cleartext CID as today, opaque edge and stream ids, packet id and
  lane.

## 13.4 Residual limits, stated

These are not closed by the design. Each is a known, bounded exposure.

1. **Group reading on non-holder devices** is as in 0.12.
2. **A malicious server with a revoked or copied device.**
   - The server can withhold a revocation or an `AuthBump` from a peer and keep relaying that
     device's old mail key.
   - The peer keeps sealing to it until an authentic frame from any honest device of that
     account reaches the peer. Every such frame carries the newer head inside its signature. At
     that point the peer fetches the tail, or holds its sends with `DirectoryWithheld`.
   - If the server also blocks every honest frame, the account has gone silent to that peer,
     which is visible.
   - Pair edges close when freshness expires (`fresh_validity`).
3. **The account root was copied.**
   - Together with a colluding server, a thief holding the root can sign a competing
     `RootRotated`.
   - Peers that see both branches raise `DirectoryEquivocation` and require re-verification.
   - A peer that the server shows only the thief's branch is deceived until it exchanges heads
     with an honest device.
   - Only out-of-band verification settles which root is real.
4. **A fabricated `Reset`.** A server can announce a recovery that did not happen. Peers show
   the key-change notice; in Strict trust mode nothing is sent until the user acknowledges.
   This is today's exposure, unchanged.
5. **Upgrade-time trust (D13).** Automatic enrolment of a second store, and enrolment on
   `LegacyResume`, trust the 0.12 server once. Such devices are labelled and removable.
6. **Server key for stores that missed Phase A** is pinned on first use, with a notice.
7. **Kept sessions at cutover.** A browser that never loaded Phase A asks for the password
   once. The share is measured.
8. **A server restore** can bring back an old password verifier. Users are told to change it.
9. **Password-only new computers** are `Uncertified` until approved. Passkey-only devices are
   `Suspended` after a password change until approved.
10. **Offline guessing by the server.** A server holding its OPRF key can test password guesses
    offline, as today. `approval_key` adds no new exposure.

## What a reviewer should try to break

For each workstream review ([implementation-plan.md](implementation-plan.md)), the reviewer
attempts at least:

- a MAC, tag or signature of one message type accepted as another;
- any state change committed on an unauthenticated or replayable message;
- any map under `proto/` still keyed by CID alone;
- any path where a cursor, counter or attach secret leaves the node before a strict commit;
- any timeout that hands one party another's identifier;
- any limit without a total, or any breach that closes an edge where deferral was specified;
- any 0.12 security record that survives a 0.13 operation which should have destroyed it.
