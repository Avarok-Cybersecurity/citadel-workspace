# Spec A: a password sign-in for an account this device does not hold

Status: on file for the agent release that carries the new loopback design (not 0.15.23), in the scoped form recommended in §5 (owner 2026-12-12: B now, A later). Nothing implemented.
SDK read: Citadel-Protocol at rev `269b4afb` (`Cargo.toml:61,65`), checked out at
the cargo git checkout of that rev (written `SDK/` below).
Agent: `wt-pq-oauth/citadel-internal-service/citadel-internal-service` (written `AGENT/`).

## 0. Answer in one paragraph

Today a password never signs in on a device that holds no account. That is not an agent oversight; it is how the protocol is built. Every connect first runs a pre-connect over a per-device **bundle**: a static auxiliary ratchet that the server checks the SYN against (`SDK/citadel_user/src/device_roster/mod.rs:1-7`). The client must load that bundle from its own CNAC before anything is dialled (`SDK/citadel_proto/src/proto/session_manager.rs:730-733`, `SessionClientNotLoaded`). The agent refuses even earlier, with `NoSuchAccount` (`AGENT/src/kernel/account_server.rs:103-111`).

The SDK has exactly two ways for a device with no bundle to get one, both register-shaped key exchanges (`SDK/citadel_proto/src/proto/node_request_device.rs:1-4,47-50`):
- **enrolment**, with a grant from a signed-in device. The new bundle is added beside the others. This is option B, "sign in with another device".
- **recovery**, with the recovery phrase. The new bundle replaces every other device's, signing them all out.

Option A means adding a **third new-device lane: the password lane**. It is the recovery lane's proof shape (an OPRF + Argon2 + ML-KEM tag bound to a fresh key exchange) combined with the enrolment lane's effect (a bundle beside the others, nothing revoked). For the pop-up it should be **ephemeral and scoped**: the bundle lives minutes, is never persisted, and the session may only do pq-oauth consent. That is an SDK protocol change (new packets, a version gate, a new session scope), so every node must run it. It rides the loopback-design agent release together with an SDK release.

## 1. How today's PQ sign-in works

### 1.1 Factors and what the server stores

- **Factors.** Every factor is an ML-KEM-1024 keypair the client derives deterministically from a seed. The server stores only the encapsulation key. To prove a factor, the server encapsulates, the client decapsulates and returns `HMAC-SHA3-256(K, "citadel-auth-v1" ‖ factor_id ‖ transcript_hash)`, and the server compares in constant time (`SDK/citadel_user/src/auth/pq/mod.rs:3-8`).
- **Password factor.** Its seed is `Argon2id(OPRF(k_user, SHA3-256(password)), salt_user)`, computed on the client only (`mod.rs:12`; `client/ksf.rs:1,15-16`). The server never stretches a password: it evaluates the OPRF with one ristretto255 scalar multiplication, encapsulates, and compares tags (`mod.rs:15-17`; `oprf.rs:64-65`).
- **Server's per-account record**, `PqAuthRecord` (`record/mod.rs:71-78`):
  - `policy`: Password, KeyOnly or PasswordAndKey;
  - `salt_user`, `prf_eval_salt`;
  - `ksf` (Argon2 parameters);
  - the factors, each with an `EncapsulationKey`, an optional WebAuthn `credential_id` and a label (`record/mod.rs:45-55`).
  - The record says of itself: "never anything a guess could be checked against without the OPRF seed" (`record/mod.rs:1-2`).
- **OPRF seed.** One per tenant, "kept apart from the account rows (on the Durable Object, in its key-value storage), so a copy of the rows alone cannot drive an offline guess" (`oprf.rs:29-31`). The per-user key is derived as HKDF-SHA3 of the seed and the username, and decoys for unknown usernames are derived the same way (`oprf.rs:47-49`; `server/decoy.rs:11-14,24`).
- **Device bundles.** The server's device roster holds one bundle per enrolled device, up to `MAX_DEVICES = 16` (`device_roster/mod.rs:1-11,33`). Before the first enrolment, the account's single bundle is the static auxiliary ratchet in its session crypto (`device_roster/mod.rs:3-5`).
- **Hosted settings** (both hosts build them in one place: `wt-pq-oauth/citadel-workspace-server-kernel/src/kernel/sign_in/pq.rs:1-6,56-75`):
  - Argon2id at OWASP's floor: 19 MiB, 2 passes, 1 lane (`deploy/tenant-worker/wrangler.toml:93-95`; `SDK/citadel_crypt/src/argon/argon_container.rs:363-367`);
  - security-key relying party `work.avarok.net` (`wrangler.toml:100`);
  - resume credentials up to 7 days (`wrangler.toml:105`);
  - throttle `RECOMMENDED` (`pq.rs:16-19`): 5 failures or 20 starts per 15 minutes, lockout of 1 minute doubling up to 1 hour (`throttle/policy.rs:30-37`).

### 1.2 What the device holds

- **The CNAC** (client network account): the account's username, CID, connect info and session crypto, including the bundle. `id.search(&acc_mgr)` must find it before a credentialed or PQ sign-in can start (`session_manager.rs:715-733`).
- **The agent's own record of the account's server host.** Without it the account is refused (`AGENT/src/kernel/account_server.rs:10-12,50-67`).
- **Optionally:**
  - a resume credential (`AGENT/src/kernel/sign_in/factors.rs:8`);
  - RE-VFS roots;
  - the device's ML-DSA-65 sign-in key and certified P2P signing key. These come with enrolment (`SDK/citadel_proto/src/proto/pq_sign_in/enrol/mod.rs:21-27`; `node_request_device.rs:34-36`).

### 1.3 The sign-in itself

- Pre-connect runs over the bundle.
- Then `AUTH_START` is sent in place of STAGE0 (`pq_sign_in/connect.rs:1-2,34-35`).
- The server answers with a challenge. An unknown username gets decoys indistinguishable from a real password account (`messages/login.rs:38-39`).
- The client returns the tags in STAGE0 (`messages/login.rs:107`).

### 1.4 What "sign in with another device" (B) transfers

- **The SDK side.** The signed-in device issues a grant. The server keeps only the SHA3-256 of the grant's secret, bound to the new device's id and ML-DSA key digest, for 10 minutes, and forgets it on first presentation (`device_roster/mod.rs:9-11`).
- **The agent's pairing blob** (`AGENT/src/kernel/pairing/codec.rs:35-42`) carries:
  - username and server address;
  - the enrolment grant;
  - the RE-VFS roots;
  - optionally a handover with the account's root signing key and approved devices.
- **The new device.** It runs register STAGE0/STAGE1 for the account's CID, then `ENROL_START`. The server checks the grant and the device key's signature over the exchange's channel binding, then adds the exchange's ratchet as a bundle beside the others (`enrol/mod.rs:1-7`).

### 1.5 Recovery

- The new device proves the recovery phrase inside a register-shaped exchange: `RECOVER_START`, then `RECOVER_CHALLENGE`, then `RECOVER_PROOF`, then `RECOVER_DONE` (`pq_sign_in/recover/mod.rs:4-10`).
- The server throttles and checks admission before it looks the account up (`recover/server.rs:57-66`).
- On success it installs the ratchet "in place of every other device's" (`recover/server.rs:1-3`; `messages/recover.rs:27-29`).
- The session that follows has the Recovery scope: credential management only, enforced at packet dispatch. The application is never told the session exists (`pq_sign_in/restrict.rs:1-5,18-25`; `citadel_types/src/auth/mod.rs:97-105`).
- Every node must run it (`RECOVERY_SINCE`, `version_gate`; `recover/mod.rs:15-17`).

## 2. What a password alone recovers on a fresh device today

**It recovers nothing.**
- The agent refuses before dialling: "This computer has no account named …" (`AGENT/src/kernel/account_server.rs:103-111,127-129`).
- The SDK refuses too: `SessionClientNotLoaded` (`session_manager.rs:730-733`). The E2E lane also observed "Client does not exist" (`AccountClientNonExists`, `citadel_io/src/error/code.rs:98,554`).
- The main sign-in turns that refusal into the "sign in with another device" offer (`citadel-workspaces/src/components/useLoginHandler.ts:121`).

**Why Connect needs the local account.** Two reasons:
1. The SYN and pre-connect are checked against a device bundle that only an enrolled or recovered device holds. The password proof rides inside a session that already exists.
2. The client reads the server address, the WebSocket endpoint and the account's full name from its own CNAC (`session_manager.rs:734-756`).

So yes: it is the client-side CNAC, and above all the bundle in it, that must exist locally. A password proves a factor; it is not a key exchange the server will accept a session from.

**What a password could cryptographically recover.** It can re-derive the password factor's ML-KEM key (via the OPRF and Argon2), and with it prove the factor to the server. It cannot recover any of these, because none is derived from the password:
- the bundle;
- the RE-VFS roots;
- the device's ML-DSA keys;
- the account's root signing key.

## 3. What A needs, layer by layer

### Design A1 (recommended form of A): an ephemeral, consent-scoped password lane

Wire format, a new `NewDeviceAsk::Password` beside Recover and Enrol (`node_request_device.rs:47-50`), on a register-shaped exchange:

```
DO_REGISTER STAGE0 / STAGE1        unchanged: fresh ML-KEM key exchange, fresh ratchet
PASSWORD_START     C→S  LoginStart{username, oprf blinded element, admission token, offered factors}
                        + DeviceOffer{label} + Purpose::ExternalConsent
PASSWORD_CHALLENGE S→C  OPRF evaluation, salt_user, ksf, an encapsulation per factor the policy
                        requires (password; plus the security key for PasswordAndKey), or decoys
PASSWORD_PROOF     C→S  the tags over (channel binding ‖ start ‖ challenge), as RECOVER_PROOF
PASSWORD_DONE      S→C  {cid, full_name, expires_at}: this exchange's ratchet is an EPHEMERAL bundle
```

Then the pop-up dials an ordinary `Connect` over that bundle, using its in-memory CNAC. Nothing is persisted: the pop-up's agent has no storage (`citadel-workspaces/src/oauth-popup/consent-agent.ts`). The session is signed in with a new `SessionScope::ExternalConsent`.

What each layer must do:

- **SDK, citadel_user:**
  - a new `SessionScope::ExternalConsent` (`citadel_types/src/auth/mod.rs:97`);
  - a new `AdmissionKind::PasswordDevice`, with its own Turnstile action (`auth/pq/admission.rs:46-51`);
  - a transcript purpose;
  - a `build_password_device_challenge` that reuses the login challenge's decoys;
  - roster support for an ephemeral slot that holds a TTL, does not count against `MAX_DEVICES` (or is capped at 1 per account) and is never listed as a device.
- **SDK, citadel_proto:**
  - the new packets, mirroring `pq_sign_in/recover/{client,server,state}.rs`;
  - throttle and admission before the lookup (copy `recover/server.rs:57-66`);
  - refuse every failure alike (`recover/server.rs:23-26`);
  - a version gate as `RECOVERY_SINCE`;
  - enforcement of `ExternalConsent` at packet dispatch, like `restrict.rs`. Unlike Recovery, the application **is** told of the session and its scope, so the kernel can answer it;
  - the ephemeral bundle is dropped at disconnect or expiry.
- **Agent:**
  - a request (`ConnectWithPassword` or a `Connect` flag) that runs the lane, then Connect, in memory;
  - no `server_host` record and no resume credential;
  - the in-page agent must refuse to persist it.
  - Roughly 300–500 lines plus types and bindings. Rides the loopback-design agent release (agent-wasm and native).
- **Workspace kernel:**
  - `ConnectionFacts` gains the scope;
  - a session in the `ExternalConsent` scope may send only `ExternalApps::{Describe, Authorize, Deny}`, and everything else is refused. That is one guard in `command_processor/external_apps.rs` / `answer_frames.rs`, with tests and controls.
  - Optionally require that scope for Describe, so a full session cannot approve either. This strengthens owner rule (2): the pop-up's own credential step.
- **Tenant worker and server wasm:** a rebuild with the new SDK. No new routes, since sign-in rides the existing WebSocket. Settings unchanged (`PqSignIn`).
- **Identity crate:** nothing.
- **Migration:**
  - PQ accounts need none: the record already has the password factor.
  - Accounts with no PQ record cannot use it. The roster already refuses them with `PqSignInUnavailable` (`device_roster/mod.rs:38-49`).
  - Older nodes refuse the lane at the version gate.
- **Size:** SDK ≈ 1,500–2,500 lines with tests (the recovery lane, which is similar, spans `recover/` with 4 files plus `tests_recovery*.rs`, 4 test files: UNVERIFIED line counts). Agent ≈ 400 lines. Kernel ≈ 150 lines. One SDK release, then the loopback-design agent release.

### Design A2: a persistent password enrolment

The same lane, but the bundle is persisted as an ordinary device (enrolment's effect).
- Fewer SDK changes: no new scope and no ephemeral slot.
- Each pop-up sign-in would use one of 16 device slots and leave a device behind.
- A full-scope session from a password alone, on any machine.
- **Not recommended** (see section 4).

### Design A3: a server-held, password-wrapped account envelope

The server stores the account's device-independent state (the bundle, or the RE-VFS roots), encrypted under a key derived from `rwd`. The client fetches it after the OPRF.
- It adds a server-held ciphertext whose offline guessing costs only Argon2 once the OPRF seed is also taken.
- It recovers file roots from a password, which contradicts the phrase-only recovery design (`AGENT/src/kernel/requests/recover_account.rs:1-9`).
- **Rejected.**

### Design A4: re-creating the CNAC on the server

The server re-creates a client CNAC and hands it over. This puts client secrets on the server and violates "servers verify, clients compute". **Rejected.**

## 4. Security implications

1. **Offline guessing, DB stolen without the OPRF seed.** Impossible. That is the record's stated design (`record/mod.rs:1-2`; `oprf.rs:29-31`). A1 adds no server-side data.
2. **Offline guessing, DB and OPRF seed both stolen.** One Argon2id per guess at OWASP's floor of 19 MiB × 2 passes (`wrangler.toml:93-95`). This is unchanged by A1. A3 would make it worse (a ciphertext to test against).
   - Recommendation regardless of the option chosen: raise `PQ_KSF_*`. The record stores `ksf`, so it can rise per account (`record/mod.rs:19-21`).
3. **One intercepted exchange.** It is sealed under the fresh ML-KEM ratchet from STAGE1 ("Everything after STAGE1 is sealed", `recover/mod.rs:12`), so a passive attacker sees nothing.
   - A classical attacker who breaks that seal still cannot test guesses: each guess needs the server's OPRF key.
   - A **quantum** attacker who breaks that seal can read `k_user` as the discrete log of the evaluation relative to the blinded element, because the OPRF is ristretto255 (`oprf.rs:64-65`). It can then test guesses offline against the tag.
   - This is a property of today's OPRF, not new in A, but A puts it on a new public surface (every workspace host's pop-up).
   - Mitigation: the ML-KEM-1024 seal must be broken first, and the factor keys are ML-KEM, so "PQ-only" holds for everything except the OPRF's blinding. Flag this to the owner. A PQ OPRF is out of scope.
4. **Online guessing.**
   - The same per-username throttle as sign-in and recovery (5 failures / 15 minutes, lockout up to 1 hour), keyed before the lookup.
   - Decoys hide whether the account exists (`messages/login.rs:38-39`).
   - Turnstile through the new `AdmissionKind`, opt-in per workspace as today.
   - Side effect: anyone can lock a member out of sign-in by failing five times. That is true today for the main sign-in; A adds a new place to do it from.
   - Throttle state on the Durable Object across evictions: UNVERIFIED.
5. **"Servers verify, clients compute"** is preserved by A1:
   - Argon2 and decapsulation stay on the client;
   - the server does the OPRF evaluation, encapsulation and constant-time compare;
   - no classical signature is introduced.
   - A3 and A4 violate it.
6. **Losing device binding: the main risk.** Today a stolen or phished password alone is useless on an attacker's machine; the attacker also needs an enrolled device or the phrase.
   - **A2 removes that:** a full session from a password anywhere.
   - **A1 confines it to the ExternalConsent scope.** An attacker with the password can only authorize an app that an admin registered, for grants the member holds, and the code goes only to that app's registered origin (exact allowlists, contract §2). An attacker gains nothing unless they control a registered app's origin.
   - Even so, A1 means a password alone can consent. B keeps device binding: the consent requires the person's own device.
7. **Phishing.**
   - A password typed into a page that only looks like the pop-up (on another host) is leaked whatever the protocol. Issuer pinning protects the app, not the person.
   - Under A1, a leaked password reaches only the consent scope (item 6).
   - B's approval happens on the person's own device. Passkeys (KeyOnly, WebAuthn bound to the relying party `work.avarok.net`) resist phishing outright. A1 should also accept the security key for KeyOnly and PasswordAndKey accounts, and must require every factor the policy names (`device_roster/mod.rs:35-49` is the model).
   - The relying party is a registrable suffix of `*.work.avarok.net`, so WebAuthn works in the pop-up there. On a custom domain it does not: UNVERIFIED in practice.
8. **Compromised server.** Under A1 it learns nothing it doesn't learn from today's sign-in. Under A3 it would hold password-wrapped account state.
9. **Interplay with recovery.**
   - A1 never revokes devices and never recovers RE-VFS roots or signing keys. Recovery stays phrase-only.
   - A password change (step-up) must invalidate live ephemeral bundles.
10. **No OPRF-seed backup** (owner decision). Losing the seed already breaks every password factor. A1 makes the password the only way into consent from a fresh browser, so a seed loss also breaks pq-oauth sign-in for password-only members until they reset (phrase), or until B is offered as well.

## 5. Recommendation

- **Now: B.** No protocol change. It keeps device binding, matches the main sign-in's own no-account path (`useLoginHandler.ts:121`), and needs no SDK release. Its cost is UX: the person needs a second signed-in device.
- **If one-step sign-in from a fresh browser is wanted: A1.** It is ephemeral, scoped `ExternalConsent`, proves every factor the policy requires, has its own admission kind, uses the same throttle, and the kernel refuses everything but consent on that scope. Ship it with an SDK release and the loopback-design agent release. Raise Argon2 above the floor at the same time.
- **Never A2, A3 or A4.**
- **C** reads the browser's existing account record on the workspace host. Helpful only to people who already use the app on that exact host, and the pop-up would then depend on stored state.

| | A1 (password lane, scoped) | B (another device) | C (this browser's record) |
|---|---|---|---|
| Device binding | lost for consent only | kept | kept (record already on device) |
| Phishing exposure | password grants consent scope | approval on own device | password + existing local record |
| Offline-guess exposure | unchanged (OPRF seed needed) | none new | unchanged |
| PQ | ML-KEM factors; OPRF ristretto255 (existing) | ML-DSA grant + ML-KEM exchange | as today |
| UX | one step, any browser | needs a second signed-in device | works only where already used on that host |
| Change size | SDK ≈1.5–2.5k lines, agent ≈400, kernel ≈150 | pop-up UI reusing pairing; no protocol change | pop-up reads IndexedDB; agent policy change |
| Release dependency | SDK release + the loopback-design agent release, every node | none (UI only) | none, or small agent change |

UNVERIFIED items:
- SDK line counts;
- whether throttle state survives Durable Object eviction;
- WebAuthn in the pop-up on custom domains;
- the exact `version_gate` mechanics for a new lane (only `RECOVERY_SINCE`'s existence was read: `recover/mod.rs:15-17`).
