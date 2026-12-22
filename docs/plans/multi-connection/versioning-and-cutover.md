# Versioning, migration and cutover

Part of the [0.13 design](README.md). Covers §12. The upgrade jobs of §12.7 are in
[test-plan.md](test-plan.md).

## 12.1 Constants and version reporting

- `citadel-protocol/citadel_proto/src/constants.rs`: `MINOR_VERSION = 13`, `PATCH_VERSION = 0`
  (today 12 and 17, lines 50 and 87).
- `proto/version_gate.rs:17`: `OLDEST_PEER_PROTOCOL_VERSION = (0, 13, 0)` (today `(0, 12, 10)`).
  The minimum equals the new version: a hard cutover, everyone updates.
- The refusal is `ErrorCode::ProtocolVersionUnsupported` (550), text unchanged. A deployed
  0.12 node's own gate already refuses any other minor by name.
- `ServiceConnectionAccepted` gains `protocol: (major, minor, patch)`. A greeting without the
  field means "older".
- `/.well-known/citadel-version` is answered by the tenant's node from its compiled constant.
- One constant, `FIRST_AGENT_RELEASE_FOR_PROTOCOL_0_13`, feeds the release gate, the page check
  and the "Update now" target.
- The tests that pin the floor (`version_gate.rs:97-112`) and the seven `*_SINCE` gates change
  in the same commit.

## 12.2 Server migration: a resumable tenant pass

A versioned, chunked state machine in DO storage. It runs when a tenant's protocol flag is
flipped, before that tenant admits any 0.13 carrier.

- A step marker and cursor per step; a DO alarm advances it; each chunk is one transaction;
  every step is idempotent.
- While it runs, a SYN gets `Busy`.
- A SQLite point-in-time-recovery bookmark is recorded at the start. Restoring it draws a new
  storage incarnation.
- A dry-run route, on a staging tenant, runs the pass against a copy and reports counts.

| Step | What it writes |
|---|---|
| M1 Identity | `DeviceBundle` and `IdentityHead` beside the 0.12 CNAC; `auth_epoch = 1`; `device_ok_epoch = 1` for devices with a valid 0.12 record; `StolenDevices` carried over; the `FIRST_DEVICE` alias for never-enrolled accounts. |
| M2 Mailboxes | Every undelivered row copied into the account log in order, audience `Device(d)` resolved through the alias, tagged `migrated`, mail-key epoch 0. Block `[mig_lo[d], mig_hi[d]]`. |
| M3 Floors | `legacy_cursor[d]`; `served_floor[d] = mig_lo[d] − 1`. |
| M4 Signals | SDK mailbox signals copied as `Signal` entries. |
| M5 Resume records | Kept readable for `legacy_resume_window`. **Records of sessions that ended under 0.12 are not carried** (V32). |
| M6 Channels | A `seq` backfilled on every channel page. |
| M7 Read cursors | Each resolves to its message's seq; a deleted message resolves to the greatest seq at or before its time. |
| M8 Group seats | Every membership marked `Unassigned`, with the member's legacy group cursor recorded. |
| M9 Tree | One row per node with `rev = 1`. |
| M10 Server-held stamps | Node chat reactions and app KV stamps become `(wall, 0, zero ReplicaId)`. Client-held stamps are converted in §12.3. |
| M11 Server key | The tenant ML-DSA key and rotation root, generated during Phase A, are bound to the tenant. |

**Cursor inheritance is a seq range.** The first attach from a device whose `legacy_cursor`
equals the server's inherits; its cursor starts at `mig_lo[d] − 1`. Every other replica of the
device gets `LogGap { ackers: [the inheritor] }` and a `SyncDebt`.

## 12.3 Store migration (per store, under the exclusive store lock)

1. **New databases.** Create the `citadel-0.13-…` stores and copy from the 0.12 databases
   read-only. Never write a 0.12 database.
2. **Identity.** Draw the `ReplicaId` and the attach chain. Use the Phase A enrolment, or enrol.
3. **Stamps (V37).** Convert every `edited_at`, `at` and `updatedAt` to
   `(wall, 0, zero ReplicaId)`, clamped to the migration time. This covers conversations,
   reactions, settings and the RE-VFS index. Two stores migrated independently from one 0.12
   copy produce identical stamps, and equal stamps tie-break by content hash, so they converge.
4. **ILM.**
   - The legacy source `(cid, device, zero replica)` stays open for entries tagged `migrated`.
   - Each new source starts at id 1 with a signed `SourceStart { previous, final_id }`.
   - No store drops outbox rows.
   - **A stale copy does not re-send blindly (V38).** A store migrated from a browser copy
     older than `BROWSER_COPY_STALE_AFTER_MS` is marked `stale_origin`. It does not re-enqueue
     its outbox until it has completed replica sync with a sibling and dropped the rows the
     sibling's delivered frontier shows as delivered. With no sibling ever reachable, it
     re-enqueues after `stale_origin_wait`; the receiver's watermark refusal is then the second
     line.
5. **Credentials.**
   - The page reads the cutover snapshot, honours its tombstones first, and hands each grant to
     the node that will hold the account.
   - `LegacyResume` or `LegacyDeviceKey` is exchanged two-phase.
   - The snapshot entry is deleted after the credential is confirmed. A second store presenting
     the same grant inside the window is honoured.
6. **Server key.** Pin the key and rotation root from the snapshot.
7. **Group seats.** Claim as in [pair-edges-and-ownership.md](pair-edges-and-ownership.md) §4.8.

## 12.4 Rollout: one gated job, three phases

### Before the job starts

Closes R42, V35.

- **Pin what is actually deployed.**
  - Download the published agent release assets by tag and digest for the current release
    (0.15.34 today), for the bridge release, and for the oldest release still seen in telemetry
    or still able to connect.
  - Record the deployed Worker version id and the page bundle hash from production.
- **The upgrade job runs as a matrix over those agent versions.** Frames for the gates are
  recorded from them.
- If an old agent cannot be supported, raise `OLDEST_PEER_PROTOCOL_VERSION` on the 0.12 line
  first, so those agents are moved to a known release.
- **Freeze** protocol-affecting merges to master between capture and the first flip, or
  re-capture.
- The wt-edge is deployed serving `/wt` and `/wt/13`.
- Self-hosting operators are told the date and told to turn agent auto-install off.

### Phase A: an ordinary 0.12-protocol release

Closes R29, V29, V31, V32, V39. It goes out through the normal update path, so it is not a
forced reload.

*The Phase A page:*

1. **Snapshots** every kept-session record to a new database that no 0.12 code deletes.
2. **Records tombstones.** An explicit sign-out, account removal or deregister writes a
   tombstone for that cid and deletes its snapshot entry. A give-up or a version refusal does
   not. The 0.13 page honours tombstones before any `LegacyResume`. Server side, a 0.12
   `Disconnect` or `Deregister` deletes that device's resume record.
3. **Enrols** each never-enrolled account under its live session, and collects legacy key
   fingerprints.
4. **Receives and stores the 0.13 server key and rotation root** over the authenticated 0.12
   session.
5. Its in-page agent **parks** on code 550 and on the ten-minute give-up.
6. **Reports** `{ snapshot held, enrolled, server key held, legacy key count }` to the tenant
   Worker. A report counts only once the client has actually loaded this build.
7. **Its service worker never navigates a busy client.** It asks each client whether it is idle
   (no call, no transfer, no unsent composer text, no document with held edits), navigates only
   idle clients, re-checks on `visibilitychange`, and after `sw_takeover_max_wait` prompts
   instead of forcing. The 0.13 page's service worker uses the same rule at Phase B.

*The bridge agent* (0.12 protocol, an ordinary agent release):

1. **Parks** on 550 instead of calling `reconnect/report.rs::fail`.
2. Persists its kept sessions to the snapshot through the page.
3. **Its updater is protocol-aware.** It installs a release that raises the protocol minor only
   when every server it holds reports that minor, and then promptly. It can fetch by exact tag.
   It refuses the page's idle-install for such a release while a held server is still on 0.12.
4. It is the pinned artefact offered for downgrade (§12.6).

*The gate to leave Phase A:*

- `cutover_snapshot_share` of the clients active in the last seven days have reported;
- the enrolled share is at `cutover_enrolled_share`;
- at least `cutover_phase_a_min` of soak has passed;
- installed iOS and Android PWAs have been seen to take the build on real devices.

### Phase B: flip tenants in cohorts

Closes V26; decision D10.

- **Both protocol generations run in production.** A per-tenant `protocol` flag in DO storage
  selects the 0.12 or 0.13 server build. Default implementation: two Durable Object classes in
  one Worker. If both builds do not fit one Worker, a second Worker script with per-tenant
  routing. The Worker serves each tenant the page build that matches its flag.
- **Order:** internal tenants; a canary cohort with a soak of `cohort_min_soak`; widening
  cohorts.
- Each cohort's exit gate is the canary probe plus the migration counts (M2, M7, M9) checked
  against the dry run.
- Flipping a tenant runs §12.2 for it. Until its first 0.13 admission it can be flipped back.
- **Installed-agent users during the flip (V31).** On a flipped tenant, a page that finds a
  0.12-protocol agent runs the account on its in-page node as a separate replica, and shows a
  non-blocking banner: "Citadel Agent will update shortly."
  - A bridge agent updates as soon as all its servers report 0.13.
  - An older agent updates at Phase C.
  - Nobody is locked out, and nobody needs an exact-tag fetch from an agent already in the
    field.
- **Hold answer (to verify).** For `legacy_hold_window` a 0.12 first frame may be answered with
  a legacy refusal led by "Session Already Connected". This is a second line only.

### Phase C: promote the agent

- The 0.13 agent is built, signed, notarised and attested before Phase B, and published as a
  prerelease. Bridge agents fetch it by exact tag once their servers flip.
- After the last hosted cohort is flipped and its probe has passed, the release is promoted to
  latest. Only then do pre-bridge agents auto-update.
- The probe completes a real 0.13 handshake on a canary tenant for four cases: a legacy
  never-enrolled account; an enrolled multi-device account; a device added by pairing; a
  recovered account.

## 12.5 What the user sees

A new module, `update-required.ts` under `citadel-workspaces/src/lib/version/`, is the only
place that decides the wording. No UI copy handles `ProtocolVersionUnsupported` today.

| Situation | Detected by | User sees |
|---|---|---|
| Agent older than the server | Greeting `protocol` below 0.13, or absent | The account runs in the page. Banner: "Citadel Agent will update shortly." After Phase C: "[Update now]", one click. |
| In-page node older than the server | Corroborated refusal | "Reload to update Citadel. [Reload]" |
| Server older than the agent | Corroborated refusal, ours above theirs | "This workspace's server is out of date." The account is parked. |
| Old cached page | Service worker | The page reloads itself when idle. |
| Refusal seen once | `VersionSuspect` | Nothing. |
| Device not certified | `Uncertified` | "Finish setting up this device." |
| Device awaiting re-certification | `Suspended` after a passkey-only step-up | "Approve this device from <primary> to read messages here." |
| Password changed elsewhere | `StepUpRequired` | "Sign in again." |
| Store rolled back | `ReplicaRolledBack` | A local notice: "This device was restored to an earlier state and is catching up." |
| Store copied | `SecurityNotice` | "This account was opened from a copy of this browser." |
| Contact recovered their account | `Reset` | The existing key-changed notice, once. |
| Server restored from a backup | `auth_record_restored` | "This workspace's server was restored from a backup. Change your password." |
| Server key not verified in advance | first-use pin | "This device could not verify the server's new key in advance." |
| Tenant at its cap | The distinct refusal | "This workspace has reached its connection limit." |

## 12.6 Parked accounts

"Server older than me" is not a give-up. The agent keeps the account, its store and its outbox.

- **Retry.** Exponential backoff from 30 s to a day; also at each start, on user action, and
  when the well-known version changes.
- **Copy.** "Ask its administrator to update it" only for a self-hosted server; a hosted tenant
  mid-flip shows "Updating this workspace…".
- **A way back that can be reached and that sticks (closes V34).** A self-hosted 0.12 site
  serves a 0.12 page, which cannot drive a 0.13 agent socket.
  - The 0.13 agent answers a 0.12 page socket with the greeting and the one notification that a
    0.12 page already renders, carrying the explanation.
  - The offer itself, "Install the previous Citadel agent", is raised through the native
    surface (Citadel Agent.app, tray), not the page.
  - The artefact offered is the **bridge agent**. Its updater ignores releases that raise the
    protocol minor until a held server reports that minor, so the user does not loop.
  - 0.13 stores are new files beside the untouched 0.12 ones, so the bridge agent resumes where
    0.12 left off.

## 12.8 Rollback contract

- **Rollback is per tenant, and valid until that tenant's first 0.13 admission**, which writes
  `point_of_no_return`. The procedure checks the marker of the tenant being rolled back.
- Because tenants flip in cohorts, a migration fault found in one cohort leaves every later
  tenant on 0.12 and untouched.
- After the marker, recovery is forward-only by a 0.13.x release.
- **Security state is never additive (I22).**

| 0.13 operation | 0.12 material destroyed in the same transaction |
|---|---|
| Revoke a device; name a device lost in recovery; `Reset` | That device's 0.12 bundle and resume records. |
| Change a password or factor; recover | The 0.12 auth record is overwritten. |
| Any `auth_epoch` bump | Every 0.12 resume record of the account. |
| A 0.12 or 0.13 sign-out of a device | That device's resume record. |

- Clients keep their 0.12 databases untouched, and the bridge agent stays installable.
