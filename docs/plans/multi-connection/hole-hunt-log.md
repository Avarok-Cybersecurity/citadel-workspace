# Hole-hunt log

Part of the [0.13 design](README.md). Every hole found across three adversarial review rounds, and how it was closed. Section numbers (§4.1 and so on) are the design's own; the table at the end maps them to files.

- Round 1 reviewed revision 2 and found H1–H68.
- Round 2 reviewed revision 3 and found R1–R57.
- Round 3 reviewed revision 3's successor and found V1–V51 (13 critical, 25 high, 10 medium, 3 low). Revision 4 closes them.

None is open without a closure or a default. Limits that cannot be closed by design are in [security.md](security.md) §13.4. New holes found during implementation review are appended here in the same format.

## Round 3: V1–V51

| # | Sev | Hole | Closed by |
|---|---|---|---|
| V1 | critical | Stale replica locked out once its bundle rotates | §4.1 bootstrap admission (server-authenticated, factor-proved, keeps device and `ReplicaId`); `BundleUnknown` hint so "bundle gone" is not "network down"; §5.1 `StepUpOnly` kept until every replica confirms. Gate: replica B returns after the overlap. |
| V2 | critical | No directory entry for recovery or root loss | §5.3 `RootRotated` and `Reset` with a server-sequenced `ResetEpoch`; peers treat a `Reset` as key-changed, never equivocation; the new chain revokes all old devices. Gate: recover with the primary gone. |
| V3 | critical | Copied store keeps its device key and maybe the root | §5.2 and §5.3: `AuthBump` suspends every device key; `DeviceRekeyed` re-certifies, automatically by the password-derived `approval_key`; the primary also rotates the root. Residual for a copied root in §13.4 item 3. |
| V4 | critical | Freshness and fork detection defeated | §5.3: `(seq, hash)` heads in every frame, rekey, claim and hello; authority-ordered resolution; no "first seen wins"; a device cannot vouch for itself. §4.6 direct tail exchange. |
| V5 | critical | Device-signed checkpoint rewrites state | §5.3: only root-signed checkpoints are trusted, with `prev_hash`, `seq` and `root_history`; device checkpoints removed. |
| V6 | high | Copy that never confirms keeps a Full edge | §6.1: pre-confirm edge restricted and timed; one live edge per replica with a probe test; hash-chained attach secrets so two holders diverge; second unconfirmed issuance is a fork. |
| V7 | high | Log frames unauthenticated | §8.1 `frame_sig` inside the seal, verified before dedupe (I24); `IdReuse` refusal; byte-identical fast-path copy; labels added. Cost stated in D12. |
| V8 | high | Resume MACs lack type and direction separation | §4.2 typed transcript with per-message labels, role bit, edge id and proposal hash; §4.7 confirm carries both nonces; refusals echo the proposal nonce. Model-check with a replaying server. |
| V9 | high | Wraps only for replicas known at rotation | §5.5: a late replica rotates at once; `KeyDebt` and `ParkedEntry`; siblings wrap on demand; wraps verified against the signed public key. |
| V10 | medium | Server key trust chain | §4.1: per-deployment rotation root; key delivered over the authenticated 0.12 session in Phase A; first-use pin only with a notice. |
| V11 | low | Cookie not bound to the SYN | §4.1: cookie over `retry_nonce`, and the clear part including the cookie is the SYN's associated data. |
| V12 | low | HELLO releases capabilities before server auth | §4.1: `supersedes`, `replace` and `ReplicaId` moved to `PROOF`; HELLO carries only mode, factor kinds, the blinded element and an inert grant handle. |
| V13 | critical | Epoch has one holder until wraps land; no state for "no key" | §5.5: `MailKey` and full wrap coverage in one transaction; `Undecryptable` park plus `KeyDebt` (I13 amended); `MailKeyLost` produces `Expired`. |
| V14 | critical | Device with no valid key blocks the whole account | §5.5 `Dormant` state, excluded from the roster check; `skipped_since` marker, `LogGap` and `SyncDebt` on return. Gate with one device offline. |
| V15 | critical | Counters and cursor roll back under a matching token | I23, §6.1: strict-durability reservation for every replica counter; ack and confirm only after a strict commit; §8.1 `IdReuse` refusal. |
| V16 | critical | Seat hand-off commits before the fenced swap, no abort | §4.8: server fences first with `Transferring`, queues key material, validates commit and swap in one transaction, and returns the seat on expiry or refusal. |
| V17 | critical | Never-enrolled: mail to `FIRST_DEVICE`; Genesis key per computer | §5.4 alias written with `Genesis` (M1, M2); `Genesis.legacy_keys` and `LegacyKeyLink`; a key-change prompt, never a silent park. |
| V18 | critical | Bundle rotated away; replicas rotate each other out | Same as V1; §5.1 compare-and-set on `bundle_epoch`, the loser adopts; a new computer uses bootstrap for its `Uncertified` edge. |
| V19 | high | Second `LegacyResume` treated as theft | §5.2: multi-use per (cid, device) inside the window, a separate credential per replica, plain `StepUpRequired` after. |
| V20 | high | One-generation-old token raises the alarm | §6.1: confirm only after a strict commit; one confirmed predecessor kept; `ReplicaRolledBack` with a local notice; the alarm only when two holders are proven. |
| V21 | high | Stream 0 has no acknowledgement | §4.4 `CTRL_ACK`, the control journal, idempotent control frames; §4.3 rekey round deadline. |
| V22 | high | Two logs, one settle bit | §7.2: one atomic `AppendBatch`, idempotent by `idem`, with `peer_settled` and `own_settled`. |
| V23 | medium | Reattach commits on any fresh packet | §4.2: dedicated sealed `ReattachConfirm` bound to a per-carrier challenge. |
| V24 | medium | `Fresh` entries grow the chain | §5.3: `FreshHead` is off-chain and overwritable; pruning behind root-signed checkpoints. |
| V25 | medium | 1:1 document diffs have no guaranteed path | §8.2: `DocChanged` coalesced marker; §7.5 documents in replica sync; pull from an endpoint advertising the vector; §6.2 retirement says what is lost. |
| V26 | critical | Zero rollback window, all tenants at once | D10, §12.4 Phase B: per-tenant protocol flag, cohorts with soak; §12.8 per-tenant rollback. |
| V27 | critical | Storage restore forks everything | §9.4 `storage_incarnation`: chains re-adopted from clients, no alarm on token mismatch, `LogEpoch`, bootstrap for a newer bundle; CI job. |
| V28 | critical | One unversioned wrap secret | §5.1: key ids, two live, re-wrap pass, start-up canary with a named refusal, escrow, required self-hosted configuration. |
| V29 | high | Never-enrolled accounts cannot use the snapshot | §5.4, §12.4: enrolment during Phase A on 0.12; fallback `Enrol` on `LegacyResume`; "enrolled" in the Phase A gate. |
| V30 | high | Paired devices have no credential after the flip | §5.2 one-shot `LegacyDeviceKey`. |
| V31 | high | Installed-agent users locked out between B and C | §12.4: the page runs the account in-page beside an old agent, with a non-blocking banner; bridge agents update when their server flips; no reliance on exact-tag fetch from field agents. |
| V32 | high | Sign-out during Phase A leaves a usable snapshot | §12.4 tombstones that distinguish sign-out from give-up; server deletes the resume record on 0.12 sign-out; M5 does not carry ended sessions. |
| V33 | high | Second store signs Genesis with an unpinned key | §5.4: fingerprints measured in Phase A, `LegacyKeyLink`, deterministic device 1, automatic enrolment of second stores inside the window (D13). |
| V34 | high | "Install the previous agent" unreachable and undone | §12.6: 0.12 page-socket answer in the 0.13 agent, the offer on the native surface, and the bridge agent as the downgrade artefact with a protocol-aware updater. |
| V35 | high | Tests use a rebuilt 0.12 | §12.4: published assets pinned by tag and digest, production Worker and page hashes recorded, a matrix over agent versions, a merge freeze. |
| V36 | high | Unassigned seats have no routing target | §4.8: key material queued per device in the account log; provisional claim by legacy cursor; verification by any member; rejoin after `seat_claim_window`. |
| V37 | medium | Stamp migration placed on the server | §12.3 step 3 converts client-held stamps; M10 is server-held data only. |
| V38 | medium | Stale standby re-sends old outbox rows | §12.3 `stale_origin` waits for replica sync; §8.1 watermark refusal. |
| V39 | medium | Phase A service worker reloads live pages | §12.4: Phase A is an ordinary release; the takeover asks for idleness and never navigates a busy client. |
| V40 | critical | Mail keys and freshness expire while a device sleeps | §5.5: the newest published key stays sealable; `rotate_by` binds only the holder; D14 allows sealing past expired freshness when all devices are offline. |
| V41 | high | Rate × delay sizing collapses | §4.5 path model: `max_bw × max(min_rtt, target) × gain`, startup, probing, app-limited samples excluded. |
| V42 | high | Media policed against its own rate | §4.6 policing against the grant and the capacity estimate; §4.5 media counted in-flight with a reserved share. |
| V43 | high | Duplicate-Tab fence relies on a ping | §6.3, I25: an open old socket always means a fresh `WindowId`; `WindowGen` fences a thawed tab. |
| V44 | high | Silent-drop limiters lock out victims and NATs | §4.1: `SynRetry` on overflow; cookie-valid opened SYNs bypass the failed-open bucket, which is keyed by (source prefix, CID); clamped `Busy`; hop carriers without a client address refused. |
| V45 | high | Socket cap spent before authentication | §9.3 two carrier pools; the cap is charged at `HandshakeComplete` with a role, counted per edge, so a reattach replaces in place. |
| V46 | high | One ordered App stream | §4.4: App per window, Doc per document, AppBody per large body and iHTTP; counts and stall resets per window. |
| V47 | high | Directory appends unmetered | §5.3 append limits by kind; §7.2 `mail_key_overlap`; `FreshHead` off-chain; checkpoint pruning. |
| V48 | high | `byteLength` admission degrades to permanent Busy | §9.3 preallocated pools, capped arena, drain-and-restart self-heal. |
| V49 | high | wt-edge cannot bound queues by a credit it cannot read | §3.4 per-stream `HOP_CREDIT`, backpressure in both directions, fixed per-session and per-source budgets, no overflow close. |
| V50 | medium | Rekey and directory CPU unbudgeted | §4.3 `rekey_min_interval` and `REKEY_DEFER`; §9.3 per-account CPU bucket; retained versions in the memory budget. |
| V51 | medium | Wake budget has no per-origin fairness | §7.2 two-level buckets, a reserved share for call invites and quiet origins, coalescing while a wake is outstanding. |

## Round 2: R1–R57

Closures not marked "amended" stand as written in revision 3.

| # | Hole | Closed by |
|---|---|---|
| R1 | Roster has several writers and can fork | §5.3 one chain, compare-and-set. **Amended:** conflicts resolved by authority (V4). |
| R2, R16 | `auth_epoch` bump does not evict a copied store | D7, §5.2. **Amended:** device keys are replaced too (V3). |
| R3, R19 | Move deadlocks; no idempotent retry | I11, §4.2, §4.7. **Amended:** typed MACs and dedicated confirms (V8, V23). |
| R4 | D3 removes forward secrecy | §5.5, §13.2. **Amended:** transactional wraps, sealing validity (V13, V40). |
| R5 | STAGE0 cannot carry PQ factors; bearer credential | §4.1, §5.2. **Amended:** HELLO minimised (V12). |
| R6 | Double presentation resolved silently | §5.2. **Amended:** the alarm needs two proven holders (V6, V19, V20). |
| R7 | Rollback revives revoked credentials | I22, §12.8. |
| R8, R24, R47 | Admission exhausted before authentication | §4.1. **Amended:** no silent drops (V44), bound cookie (V11). |
| R9 | Pair role defined two ways | I3, §4.6. |
| R10 | Pair edges trust a stale revocation list | §4.6, §5.3. **Amended:** `FreshHead`, heads with hashes (V4, V24). |
| R11 | The bundle is the only server authenticator | §4.1, §5.1. **Amended:** per-deployment root (V10), versioned wrapping (V28). |
| R12, R20 | Seat hand-off | §4.8. **Amended:** fence first, abortable (V16). |
| R13 | Send settles against a stale roster | §7.2. **Amended:** dormancy and overlap (V14, V47). |
| R14 | `SourceRetired` drops frames | §6.2. |
| R15, R43 | Carrier window deadlock | I19, §4.5. |
| R17 | Copied store writes under a duplicate `ReplicaId` | §6.1. **Amended:** attach chain, restricted pre-confirm edge (V6). |
| R18, R50 | Dead durable replica never retired | §6.2. |
| R21 | Future-stamp handling unsound | §10. |
| R22 | Duplicate Tab clones the window token | §6.3. **Amended:** no ping (V43). |
| R23 | Serverless document clocks restart | §10. **Amended:** generalised as I23 (V15). |
| R25, R38 | Non-inheriting replicas get no `SyncDebt` | §12.2. |
| R26, R30 | Rollback after the first 0.13 write | D5, §12.8. **Amended:** per tenant, in cohorts (V26). |
| R27 | One-shot exchanges consumed early | §5.2. |
| R28 | `Account` audience unsealable; settled sends expire unread | §7.1, §7.4, I21. |
| R29 | Deployed 0.12 agent destroys kept sessions | §12.4 Phase A. **Amended:** bridge agent, tombstones, enrolment (V29, V31, V32). |
| R31 | IndexedDB bump blocks and 0.12 offers to wipe | §6.3. |
| R32 | Freezing the legacy source drops mail | §12.3. |
| R33 | Existing groups have no seat holder | §4.8, M8. **Amended:** queueing and provisional claims (V36). |
| R34 | Migration runs after senders appended | §12.2. |
| R35 | Never-enrolled accounts share `FIRST_DEVICE` | D8, §5.4. **Amended:** alias, Phase A enrolment (V17, V29, V33). |
| R36 | "Server older" parks for a day | §12.6, §12.4. **Amended:** in-page fallback (V31). |
| R37 | Lease-holder rule loses unsent messages | §12.3. **Amended:** `stale_origin` (V38). |
| R39 | DO migration not resumable | §12.2, §12.7 Job 2. |
| R40 | Agent version conflated with protocol version | §12.1, §11. |
| R41 | `connections_max` counts every node | §9.3. **Amended:** two pools (V45). |
| R42 | Upgrade job depends on unpinned artefacts | §12.4. **Amended:** real released artefacts (V35). |
| R44 | Hosted WebTransport keeps head-of-line blocking | §3.4. **Amended:** backpressure (V49). |
| R45 | Fixed windows | §4.5. **Amended:** path model (V41). |
| R46 | Sender queues and journal unbudgeted | §4.4, §9.3. |
| R48 | Log-first multiplies writes and wakes | §8.2, §7.2. **Amended:** wake fairness (V51). |
| R49 | Server cannot police relayed Media | §4.6. **Amended:** against the grant (V42). |
| R51 | Frozen RTC host | §6.3. |
| R52 | Resync makes every edge refetch the tree | D9, §9.2. |
| R53 | Budget counts live bytes | §9.3. **Amended:** preallocated pools (V48). |
| R54 | Control bucket throttles healthy edges | §4.4, §4.5. |
| R55 | Half-route cap | §4.7. |
| R56 | One Group stream blocks across groups | §4.4. |
| R57 | `PeerConnect` has no rate limit | §4.6. |

## Round 1: H1–H68

All stand as closed in revision 3, with the revision-4 changes noted.

| # | Hole | Closed by |
|---|---|---|
| H1, H16 | Copied store; two nodes on one store | §6.1 (attach chain, one live edge per replica). |
| H2, H22 | Truncation | §4.3. |
| H3, H4, H5 | SYN_ACK nonce reuse; packet-id truncation; closed-stream replay | §4.1, §3.3, §4.4. |
| H6, H23 | Implicit revocation; lockout at the cap | §5.2, §9.3; lockout by bundle loss now closed by bootstrap. |
| H7, H30 | Group key ownership | §4.8 (fence-first transfer). |
| H8, H24 | Reattach and re-root proofs | §4.2, §4.7 (typed MACs, dedicated confirms). |
| H9 | STAGE0 binds nonces only | §4.1. |
| H10, H18 | Superseded identity epochs; make-before-break | §5.1 (compare-and-set rotation). |
| H11, H35 | Unauthenticated version field and refusals | §3.2, §4.1. |
| H12 | Server-chosen `PairEdgeId` | §4.6. |
| H13, H60 | Source cap overflow | §5.3, §6.2. |
| H14, H15, H27, H61 | Log ordering, retention, gap recovery | §7.3, §7.4, §7.5. |
| H17, H36 | Document lease | §10, §6.3. |
| H19 | First-accept-wins for chat | D3, §8. |
| H20, H52, H66 | Credit | §4.4. |
| H21 | Ordering between stream 0 and data | §4.3, §4.4 (control journal). |
| H25, H51 | Relay buffers and memory | §4.6, §9.3 (pools). |
| H26 | Replica cap | §6.2. |
| H28, H37, H38 | Cutover in-flight state, ILM source, offline mail | §12.2, §12.3. |
| H29 | Calls owned by an edge | §4.8. |
| H31, H32 | Stamps; tombstone GC | §10. |
| H33 | Excluding the acting edge | §6.3. |
| H34, H58 | Dead and ghost edges after restart | §4.2. |
| H39 | No rollback | D5, §12.8 (per tenant). |
| H40 | Old tab holds the store | §6.3. |
| H41 | 0.12 first packet is a reattach | §3.2. |
| H42 | Old pages cannot say "Update" | §12.4 (idle-aware service workers). |
| H43 | Server flip and agent availability not atomic | §12.4 (bridge agent, in-page fallback, promotion at Phase C). |
| H44 | Deleting the mirror signs users out | §5.2, §12.3, §12.4. |
| H45, H56 | wt-edge | §3.4. |
| H46, H63 | SharedWorker; WebRTC in workers | §6.3. |
| H47 | One agent, two server generations | §12.6 (bridge agent as the way back). |
| H48 | Two designs disagree on the log | §7, §10. |
| H49 | No upgrade test | §12.7. |
| H50 | Read-cursor and stamp migration | §12.2 M7; §12.3 step 3. |
| H53, H54, H55, H64 | Scheduler, Media, writability, starvation | §4.5, §4.6. |
| H57 | Eviction storm | §4.1, §9.1. |
| H59 | Pair edges grow as nodes × nodes | §4.6, §9.3. |
| H62, H68 | Log quota; DO write amplification | §7.2–§7.4, §8.2. |
| H65 | Stream churn | §4.4. |
| H67 | Stream per group; one ordered App stream | §4.4 (per-window App, Doc, AppBody). |

## Section map

| Sections | File |
|---|---|
| §1, §2 (I1–I25) | [identities-and-invariants.md](identities-and-invariants.md) |
| §3, §4.2, §4.4, §4.5 | [connection-and-streams.md](connection-and-streams.md) |
| §4.1 | [handshake.md](handshake.md) |
| §3.3, §4.3, §5.1, §5.2 | [ratchets-per-edge.md](ratchets-per-edge.md) |
| §5.3, §5.4 | [account-directory.md](account-directory.md) |
| §4.6, §4.7, §4.8 | [pair-edges-and-ownership.md](pair-edges-and-ownership.md) |
| §6 | [stores-and-windows.md](stores-and-windows.md) |
| §5.5, §7, §8 | [server-log-and-cursors.md](server-log-and-cursors.md) |
| §9 | [server.md](server.md) |
| §10 | [data-sync.md](data-sync.md) |
| §11 | [removals.md](removals.md) |
| §12 (except §12.7) | [versioning-and-cutover.md](versioning-and-cutover.md) |
| §12.7 | [upgrade-jobs.md](upgrade-jobs.md) |
| §13 | [security.md](security.md) |
| §14 | [failure-and-recovery.md](failure-and-recovery.md) |
| §15 | [test-plan.md](test-plan.md), [implementation-plan.md](implementation-plan.md) |
| §16 | [open-questions.md](open-questions.md) |
| D1–D15, C1–C4 | [README.md](README.md) |
