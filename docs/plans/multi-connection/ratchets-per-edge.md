# Ratchets per edge, bundles and credentials

Part of the [0.13 design](README.md). Covers nonce derivation (§3.3), rekey and key retirement
(§4.3), identity records (§5.1) and credentials (§5.2).

## Why one ratchet per edge

A ratchet is a chain: each version is built from the previous one
(`RecursiveChain::new(meta_chain, prev.alice, prev.bob)`,
`citadel_crypt/src/ratchets/stacked/ratchet.rs:118-144`) plus a fresh KEM. Two writers extending
one chain commit different versions n+1, and every later packet fails to decrypt. A fork is
unrecoverable without a new handshake.

Today the fork risk is on the client:

- The client's live C2S crypto *is* the persisted account record's `crypto_session_state`
  (`citadel_user/src/client_account.rs:169`; `state_container/channels.rs:147-149`).
  `on_session_init` overwrites it at every connect (`validation.rs:347-348`).
- When any session ends, `refresh_static_ratchet` clears `update_in_progress` on that shared
  crypto (`session_manager.rs:1129-1130`), which would abort a sibling's rekey mid-round.
- The server already builds a per-session `PeerSessionCrypto` and never installs it in the
  account record (`channels.rs:132-143`).

0.13 makes the client do what the server does, and enforces it by type:

- **I2.** A `PeerSessionCrypto` is owned by one edge object per end. It is not `Clone` and has
  no serialised form.
- **I4.** Version n+1 is produced only by that edge's `RatchetManager` from n.
- `crypto_session_state` leaves the persisted form. `get_session_crypto`, `on_session_init` and
  `refresh_static_ratchet` are deleted.
- The bundle (static auxiliary ratchet) becomes a pure KDF input, used only through
  `export_secret`, with no shared anti-replay state.

## 3.3 Nonce derivation

```
nonce = keyed_hash(entropy, "citadel/0.13/nonce" ‖ direction_u8 ‖ stream_id_be32 ‖ packet_id_be64)[..nonce_len]
```

- `direction` reads the stored role bit.
- At `REKEY_AT_PACKETS = 2^30` the manager rekeys; at `MAX_PACKETS_PER_VERSION = 2^31` it
  refuses to seal.
- A journal resend is byte-identical.
- The 96-byte header is AEAD associated data once an edge is keyed (I9).

Whether the entropy bank already separates directions is to be verified; the default is that
the `direction` byte is always included.

## 4.3 Rekey and key retirement

`RatchetManager` logic is unchanged. Claims are keyed by `EdgeId` (today: by target CID,
`rekey_and_groups.rs:55-68`). Rekey traffic runs on stream 0, under its journal and
acknowledgement.

- **Sealing point.** A packet is sealed at dequeue.
- **Using a new version.** A sender seals under n+1 only after the peer confirmed it holds n+1.
  A receiver buffers a packet naming an uninstalled version (64 packets or 256 KiB, 5 s).
- **Truncation is two-party.** `TRUNCATE_PROPOSE { through: v }` only when
  `v < lowest_outstanding` and v is at least 2 behind. `TRUNCATE_QUIET` is deleted.
- **Backpressure.** A rekey is deferred while `latest − lowest_outstanding ≥ 30`. None starts
  while Held.
- **Round deadline (V21).** A round not finished within `rekey_round_deadline` aborts on both
  ends. Each discards the unfinished version with the existing `truncate_newest_to` and clears
  `update_in_progress`. The control journal carries the abort.
- **Rate and cost (V50).**
  - A peer-initiated rekey is accepted at most once per `rekey_min_interval` per edge.
  - Excess is deferred with `REKEY_DEFER { retry_after_ms }`; the edge is never closed for it.
  - Each round is charged to the account CPU bucket.
  - Retained versions count toward the account memory budget; a peer-initiated rekey is
    deferred while the account is over it.

Simultaneous rekey keeps the existing Leader/Loser logic. The tie-break reads the **stored**
role (C2S: client initiates; pair: `PairRole`), never a CID comparison computed at use, so two
edges of one account peering with each other have an order (I3).

## 5.1 Identity records

- **`DeviceBundle { cid, device, bundle_epoch, bundle, wrap_key_id }`**, write-once per epoch,
  used only through `export_secret`.
- **`IdentityHead { cid, auth_epoch, devices: [(device, bundle_epoch, status, device_ok_epoch, per-replica bundle_confirmed)], directory head }`**,
  mutable under the account write turn. `status` is `Current`, `StepUpOnly` or absent.
- **Mutable records**, unchanged: `auth_store`, `mutuals`, `byte_map`, `StolenDevices`.

**Wrapping at rest (closes V28).**

- Bundles and the tenant server key are wrapped under a key held outside DO storage. Every
  wrapped record stores `wrap_key_id`.
- **Two key ids may be live.** A resumable re-wrap pass, built like the tenant migration, moves
  records from the old id to the new. A key id is retired only when the pass reports zero
  records under it.
- **Canary at start.** The DO holds a canary record per live key id. If it does not unwrap, the
  DO admits no carrier, overwrites nothing, answers the well-known with `ServerKeyUnavailable`,
  and raises an operator alarm naming the key id. It does not silently drop SYNs.
- An offline escrow copy of every wrap key and tenant server key is kept. The deploy pipeline
  checks the canary on a staging DO before promoting a secret change.
- Self-hosted: the wrap key is required configuration, with the same canary and no default.

**A bundle change is a compare-and-set per device (closes R11, V18).**

| Change | New bundle | Old bundle |
|---|---|---|
| Enrol a device | Derived on the enrolling edge. | None. |
| Rotate; first step-up of the device after an `auth_epoch` bump | `new = edge_ratchet_v1.export_secret("citadel/0.13/c2s/bundle-rotate", TH)`, installed by compare-and-set on `bundle_epoch`. | `StepUpOnly`. |
| Any later step-up of that device at the same `auth_epoch` (the sibling replica, the loser of a race) | **None.** The server delivers the current bundle sealed on that node's own version-1 edge. | Unchanged. |
| Recovery | Derived on the recovering edge. | Every old device's bundles are deleted in the same transaction. |
| Revoke a device | None. | Its bundles, credentials and wraps are deleted; `auth_epoch` is bumped. |

- Two replicas of one device stepping up within seconds: one wins the compare-and-set, the
  other adopts the winner's bundle. Neither demotes the other.
- A `StepUpOnly` bundle is deleted when every registered, non-retired replica of the device has
  confirmed the current epoch. Retirement on idleness bounds the wait at `replica_idle_expiry`.
- A node arriving after the deletion uses the bootstrap admission ([handshake.md](handshake.md)).
  There is no state in which a correct password cannot get a device back in.
- An edge under a `StepUpOnly` bundle can only complete a step-up.
- **Client crash safety.** A client writes `PendingBundle` with strict durability before it
  acts, and promotes it after the server's answer. On start it tries pending, then current,
  then bootstrap.

## 5.2 Credentials

| Credential | Lives | Step-up? | Dies when |
|---|---|---|---|
| Password (PQ OPRF), passkey (PRF-derived ML-KEM key) | The user | Yes | Changed |
| `NodeCredential` | Per replica | No | `auth_epoch` bump, sign-out, replica retired, proven fork, `node_credential_ttl` |
| `EnrolmentGrant` | A newly approved device, once | No | Confirmed, or `enrolment_grant_ttl` |
| `LegacyResume` | A 0.12 resume grant; multi-use per (cid, device) inside the window | No | Any `auth_epoch` bump; `legacy_resume_window`; a 0.12 or 0.13 sign-out of that device |
| `LegacyDeviceKey` | A 0.12 paired device with no kept session; once per (cid, device) | No | Confirmed; any `auth_epoch` bump; `legacy_resume_window`; revocation |

**`NodeCredential` is a challenged key.** The replica holds an ML-KEM key pair, non-extractable
where the platform allows. The server issues
`grant = MAC(server key, cid ‖ device ‖ replica_no ‖ auth_epoch ‖ cred_gen ‖ H(replica KEM public key))`
and encapsulates to the replica key at each use.

**Issuance is two-phase.** A credential is issued in `SUCCESS` as pending. The client persists
it with strict durability. Until the first admission presenting it, the server keeps accepting
the credential it replaces.

**The two legacy credentials (closes V19, V30).**

- **`LegacyResume` is not a theft signal.** 0.12 copies resume credentials between the
  installed agent and its browser copy on purpose, so two stores legitimately hold one grant.
  - Inside `legacy_resume_window` each presentation from a distinct replica is honoured and
    yields a separate `NodeCredential`.
  - After the window, or after that replica has a confirmed credential, it is refused with
    plain `StepUpRequired`. No `cred_gen` bump, no notice, no closed edge.
- **`LegacyDeviceKey`.** Paired 0.12 devices sign in with the device key and hold no resume
  credential.
  - Proof: the device's ML-DSA signature over the STAGE0 transcript.
  - Accepted once per (cid, device), only while `auth_epoch` is still 1 and the device is
    unrevoked.
  - It is exchanged for a `NodeCredential`.
  - This is a bounded exception to D7, so that phones and second computers are not asked for a
    password they may never have typed.
- Both are honoured only if the device is unrevoked in the 0.13 directory, and both are void at
  the first `auth_epoch` bump (I22).

**Theft is signalled only when two holders are proven (closes R6, V6, V20).** The proof is
defined in [stores-and-windows.md](stores-and-windows.md) §6.1. On a proven fork the server:

1. bumps `cred_gen` for that replica;
2. sets the device's `device_ok_epoch` to 0;
3. closes that replica's edges;
4. appends `SecurityNotice { kind: StoreCopied, device, at }` to the account log, shown on
   every device.

A token that is one generation old with a single presenter is a rollback, handled locally, and
raises no account-wide alarm.

**`auth_epoch` and `device_ok_epoch`.**

- A password or factor change, recovery, revocation or "Sign out everywhere" bumps `auth_epoch`
  and appends `AuthBump` to the directory.
- Every edge with a stale epoch is closed. Every `NodeCredential` under an older epoch is
  refused.
- `device_ok_epoch[d]` is set to `auth_epoch` only by a completed step-up from device d. A
  non-step-up admission is accepted only while they are equal.
- **At the first step-up of a device after a bump or a `StoreCopied` notice (closes V3):**
  1. the bundle is rotated by the compare-and-set rule;
  2. the replica KEM key is regenerated;
  3. **a new device signing key is generated**, and the device is re-certified by
     `DeviceRekeyed` ([account-directory.md](account-directory.md) §5.3);
  4. the mail key is rotated ([server-log-and-cursors.md](server-log-and-cursors.md) §5.5).

**Authority to close.** `CloseEdge` on the caller's own node needs nothing more. Closing any
other edge, retiring a replica on another device, and "Sign out everywhere" need a step-up
factor in that edge's STAGE0.

## Key-separation labels

All prefixed `citadel/0.13/`. The full list is in [security.md](security.md) §13.1. A label is
never reused for a second purpose, and every MAC or signature is over a length-framed
`TranscriptHash(label, cid, [fields])`.
