# C2S handshake

Part of the [0.13 design](README.md). Section numbers (§4.1) match the hole-hunt log.

## 4.1 State machine

```
Idle ─SYN→ Reserved ─SYN_ACK→ Keyed ─STAGE0 (4 messages)→ Proven ─rekey to v1→ Open ⇄ Held → Closing → Closed
```

`Open ⇄ Held → Closing → Closed` is the edge lifetime, in
[connection-and-streams.md](connection-and-streams.md) §4.2.

### SYN (client)

- Every SYN draws a fresh `client_nonce: [u8;16]` and also a `retry_nonce`, the nonce it will
  use if asked to retry.
- `K_syn = bundle.export_secret("citadel/0.13/c2s/handshake-syn-key", cid ‖ device ‖ client_nonce)`.
- Clear part: `client_nonce`, `retry_nonce`, optional `retry_cookie`.
- Sealed part, under `K_syn`: `{ bundle_epoch, timestamp_ms, KEM alice transfer, connect mode }`.
- **The clear part, cookie included, is the AEAD's associated data (V11).**

The bundle is used only as a KDF input. It has no shared anti-replay state, so `reset_ara` at
SYN and `refresh_static_ratchet` at session exit are deleted.

### SYN (server), in order

Closes R8, R24, R47, V11, V44.

1. Peek the version ([connection-and-streams.md](connection-and-streams.md) §3.2).
2. **Pre-authentication limiters never drop silently.**
   - A per-source bucket and a failed-open bucket keyed `(source prefix, cid)` are checked.
   - Overflow of either is answered with a stateless `SynRetry { cookie }`.
   - A cookie-bearing SYN over the per-source bucket gets an unauthenticated `Busy`, which the
     client clamps.
3. **Cookie.** `cookie = MAC(boot_secret, source ‖ cid ‖ retry_nonce ‖ time bucket)`.
   - A cookie is required during `cold_start_window`, above the nonce-table high-water mark,
     after any limiter overflow, and always for bootstrap.
   - The retry SYN uses `client_nonce = retry_nonce` and carries the cookie.
   - A cookie requested later cannot be attached to a recorded SYN: the recorded SYN was sealed
     with different associated data and fails to open.
4. **Symmetric trial.** Derive `K_syn` for each `Current` and `StepUpOnly` bundle of the device
   set. A SYN that opens under none:
   - increments the `(source prefix, cid)` failed-open bucket;
   - if it carried a valid cookie, is answered `BundleUnknown` (unauthenticated, advisory);
     otherwise it gets `SynRetry`.
   - `BundleUnknown` only prompts the client to try the server-authenticated bootstrap below,
     so a forged one gains nothing.
5. **A cookie-valid SYN that opened** skips the failed-open bucket entirely. From here it is
   charged only per (cid, device) and per tenant. Junk naming a victim's CID therefore cannot
   lock the victim out.
6. **Freshness.** `|timestamp_ms − now| ≤ 120 s`, else a sealed `SynStale`.
7. **Nonce table.** Keyed `(cid, device, client_nonce)`, entries kept 240 s. A known nonce
   resends the cached SYN_ACK or drops.
8. **Charge.** The per-(cid, device) bucket, then the tenant `handshake_rate`, then the account
   CPU bucket ([server.md](server.md) §9.3). Empty: sealed `Busy { retry_after_ms }`.
9. **Reservation.** At most 4 pending per device for 30 s.
10. `ConnectionId = derive_key("citadel/0.13/c2s/connection-id", cid ‖ device ‖ client_nonce ‖ server_nonce)`,
    top bit cleared.
11. KEM bob with PSK
    `bundle.export_secret("…/c2s/edge-psk", cid ‖ device ‖ bundle_epoch ‖ H(SYN) ‖ server_nonce ‖ ConnectionId)`.

An unauthenticated `Busy` is clamped to `MAX_UNAUTH_RETRY_MS = 5000`. The client retries with
full jitter over that span, so 500 clients behind one address spread out.

### SYN_ACK

`server_nonce` in clear, then AEAD under `K_ack` of `{ bob transfer, server_time_ms }`.

### Transcript

`TH = TranscriptHash("citadel/0.13/c2s/transcript", cid, [SYN bytes, SYN_ACK bytes])`;
`kc = ratchet_v0.export_secret("…/c2s/key-confirm", TH)`.

### STAGE0: four messages on stream 0, under ratchet v0

Closes R5, V12. Nothing that identifies or empowers the client is sent before the server is
authenticated.

| # | Direction | Content |
|---|---|---|
| 1 | C→S `HELLO` | `{ mode: Full \| Manage \| Enrol \| Rekey, factor kinds, OPRF blinded element?, credential handle? }` |
| 2 | S→C `CHALLENGE` | `{ auth_epoch, storage_incarnation, challenge_nonce, per-factor ML-KEM ciphertexts, server_sig }` |
| 3 | C→S `PROOF` | `{ replica, tags, device_sig?, attach proof, supersedes: [(ConnectionId, close_cap)], replace, dir head held }` |
| 4 | S→C `RESULT` | `SUCCESS { … }` or a named refusal |

- A credential handle is a MAC'd grant. It is useless without the replica's private key and
  names no close capability.
- `server_sig = ML-DSA(tenant server key, "…/c2s/server-auth" ‖ TH ‖ kc)`. The client verifies
  it before sending message 3.
- **Client tags.** For each factor:
  `HMAC(K_i, label ‖ factor ‖ TranscriptHash(purpose, cid, [TH, kc, auth_epoch, ConnectionId, challenge bytes]))`,
  reusing `citadel_user/src/auth/pq/proof.rs`.
- **`device_sig`** co-signs the same transcript whenever the node holds a device key. It is
  never sufficient alone.
- **Check and insert**, one synchronous step after the tags verify:
  1. factors and `auth_epoch`;
  2. the attach proof ([stores-and-windows.md](stores-and-windows.md) §6.1);
  3. `supersedes`;
  4. the caps ([server.md](server.md) §9.3);
  5. `sessions.insert(key)`.
- **Factor keys stay in the edge.** A mandatory rekey to version 1 uses PSK
  `HKDF(K_1 ‖ … ‖ K_n, "citadel/0.13/c2s/factor-psk" ‖ TH)`. The edge is `Open` only at
  version 1.
- `SUCCESS` carries the `close_cap` confirmation, stream windows, the directory head and
  `FreshHead`s, the `storage_incarnation`, and a pending credential when one is issued.
- The node tells the Worker `HandshakeComplete { carrier, role }`.

If the PQ OPRF factor does not fit HELLO/CHALLENGE, a fifth message is added for that factor
([open-questions.md](open-questions.md), verify item 9).

### Server key trust

Closes R11, V10.

- Each deployment has its own offline *rotation root*. Its public key is pinned with the tenant
  server key at register. Hosted tenants use Avarok's; a self-hosted operator generates one
  (`citadel-server keygen-root`) and keeps it offline.
- A rotation is a statement signed by the pinned root, served at
  `/.well-known/citadel-server-key`.
- **Migrated accounts do not pin by first use.** During Phase A the 0.12 server sends the 0.13
  server key and rotation root over the authenticated 0.12 session, and the page stores them in
  the cutover snapshot ([versioning-and-cutover.md](versioning-and-cutover.md) §12.4).
- A store that never saw Phase A pins on first use and shows: "This device could not verify the
  server's new key in advance." The fingerprint is shown in Settings.

### Bootstrap admission: no bundle

Closes V1, V18; decision D11. For a node whose bundle is gone, stale beyond the overlap, or
never existed (a new computer).

1. **Trigger.** The client tries it automatically after `BundleUnknown`, or after 3 SYNs
   unanswered under both its `PendingBundle` and its current bundle.
2. **Bootstrap SYN**, in clear: `{ client_nonce, retry_nonce, cookie, cid, device?, KEM alice transfer }`.
   - The cookie is mandatory.
   - Charges: the per-source bucket, the `(source prefix, cid)` bucket, and the tenant
     `bootstrap_rate`, a bucket separate from `handshake_rate`.
3. **Bootstrap SYN_ACK:** `{ server_nonce, bob transfer, server_sig over the transcript }`. The
   server authenticates first, so a network failure and a missing bundle are distinguishable.
4. **STAGE0** as above with `mode: Rekey` or `Enrol`. A step-up factor (PQ OPRF password or
   passkey) is mandatory, and `device_sig` is included when the node holds a device key. Factor
   attempts are throttled by the account's existing PQ auth throttle.
5. **Outcome.**
   - Valid `device_sig` of a current or `Suspended` device plus a valid attach proof: the node
     keeps `(device, ReplicaId)`, its outbox and its seat. The device's current bundle is
     delivered sealed on the version-1 edge, or derived by the rotation rule of
     [ratchets-per-edge.md](ratchets-per-edge.md) §5.1.
   - No device key: an `Uncertified` edge ([account-directory.md](account-directory.md) §5.4).
6. An honest store and a thief's copy are told apart only by the factor. A thief without the
   password gets nothing.

### Deleted by this handshake

Displacement, `force_login`, `SESSION_ALREADY_CONNECTED`, `HeldByConnectedSession`, the
Disconnecting wait, the silent replace on upgrade, the client second-connect refusal,
`RemoteServerHoldsSession`, and the per-edge `ResumeToken` with `session_resume_store`'s
replace-all. See [removals.md](removals.md).

### Refusals a client can receive before `Open`

| Refusal | Authenticated? | Client behaviour |
|---|---|---|
| Legacy HALT (550) | No | `VersionSuspect`; terminal only after corroboration (§3.2). |
| `SynRetry { cookie }` | No (stateless MAC) | Retry with `client_nonce = retry_nonce` and the cookie. |
| `Busy` (unauthenticated) | No | Clamp to 5 s; retry with full jitter. |
| `BundleUnknown` | No, advisory | Try the bootstrap admission. |
| `SynStale` | Sealed | Correct the clock offset from the server time; retry. |
| `Busy { retry_after_ms }` | Sealed | Wait as told. |
| `StepUpRequired` | In `RESULT` | Ask for the password or passkey. |
| `ReplicaRetired`, `ReplicaRolledBack`, `ReplicaForked` | In `RESULT` | [stores-and-windows.md](stores-and-windows.md) §6.1–§6.2. |
| `TooManyConnections`, `TooManyReplicas` | In `RESULT` | Show the list; offer replace-oldest. |
| Tenant full | In `RESULT` | "This workspace has reached its connection limit." |

Nothing received before an edge is keyed is terminal or trusted.
