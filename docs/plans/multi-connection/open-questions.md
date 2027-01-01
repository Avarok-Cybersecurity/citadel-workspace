# Open questions

Part of the [0.13 design](README.md). Two lists: what needs the owner, and what an implementer
must read in the code before building. Every item has a default, so nobody is blocked; the
default stands unless overruled.

## For the owner

| # | Question | Default in the design | Why it is yours |
|---|---|---|---|
| Q1 | **One batch, or split?** The batch is a protocol generation, an agent rewrite and a page rewrite, with three rollout phases. | One batch, as asked. WP-A ships early on 0.12. | "ASAP" and "all in one" pull against each other. A split (0.13 = edges and streams; 0.14 = log-first chat and the directory) would land sooner but means two hard cutovers. |
| Q2 | **Two agent updates for desktop users (D15).** A bridge agent before the cutover, the 0.13 agent at it. | Accept two. | It bends "update at most once". The alternative leaves installed-agent users locked out during the flip and self-hosted users in an update loop. |
| Q3 | **Chat goes log-first (D3).** Every durable message is stored sealed on the server and the server sees its timing and size, even when both peers are online. Forward secrecy for chat becomes `mail_key_rotation + log_retention` instead of per-message. | Accept. | A privacy and product-claim change. The alternative (pair ratchet as the primary path, log only when offline) reintroduces "which endpoint answered" as a correctness question. |
| Q4 | **Signed messages (D12).** Each durable frame carries an ML-DSA signature: about 3.3 kB per recipient device, and a recipient can prove to a third party that a device sent a message. | Accept. | Loses deniability that ratchet-authenticated chat had. A pairwise MAC scheme would keep it and is not in this batch. |
| Q5 | **Password prompts (D7, D8).** After a password change every device asks once. A password-only sign-in on a new computer is restricted until approved from another device. A passkey-only device is suspended for end-to-end data after a password change until approved. | Accept. | More friction than today, in exchange for a copied store being locked out. |
| Q6 | **Upgrade-time trust (D13).** A second browser profile of a never-enrolled account is enrolled automatically during the upgrade window, on the old server's word, and labelled. | Accept. | The alternative is a password prompt or a key-change notice for the commonest account shape. |
| Q7 | **Sealing to an account that is entirely offline (D14).** Senders keep sealing to its newest key however old. | Accept. | Without it offline delivery fails; with it, the forward-secrecy window for a sleeping device is as long as it sleeps. |
| Q8 | **Two protocol generations in production (D10), flipped per tenant in cohorts.** | Required. | Operational cost and a merge freeze on protocol-affecting changes from capture to first flip. Without it there is no rollback at all. |
| Q9 | **Plan limits.** `connections_per_seat` must be re-set from measured edges per seat; a tenant can newly show "This workspace has reached its connection limit". | Set from measurement in the cutover deploy. | Pricing and plan wording. |
| Q10 | **The operator values.** About forty required settings have no value yet: retentions, idle expiries, rates, soak times, the Phase A exit shares (`cutover_snapshot_share`, `cutover_enrolled_share`, `cutover_phase_a_min`, `cohort_min_soak`), `legacy_resume_window`, `mail_key_rotation`, `log_retention`. | Proposed by the owning workstream from measurement, recorded with the reason. | Several are product promises (how long offline mail waits; how long a kept session survives the upgrade). |
| Q11 | **Self-hosted operators.** They must be told the date, told to turn agent auto-install off, generate a rotation root, and set the wrap key and the incarnation file. | Announce before Phase A. | Who tells them, and how much notice. |
| Q12 | **In-page hosting without SharedWorker (D2).** On browsers without it (Chrome for Android, for one), a second tab shows "Use this tab instead". | Accept. | A visible limitation on phones. The alternative keeps a leader. |
| Q13 | **Tree to one row per node in this batch (D9).** | In. | It could be deferred to shrink WP5; then the resync design falls back to whole-tree refetch. |
| Q14 | **"Mark as unread" for node channels.** The max-register read cursor cannot express it. | Not built; no such operation exists today. | Say so now if it is wanted. |

## To verify in code before building

Each is owned by the workstream named. Each has a default.

| # | To verify | Default | Owner |
|---|---|---|---|
| 1 | Direction separation in the entropy bank. | The `direction` byte is always included in the nonce input. | WP3 |
| 2 | The contents of `auth/pq/proof.rs`, `resume/grant.rs` and `resume/stolen.rs`. | Read them before WP2 starts. | WP2 |
| 3 | The "Session Already Connected" hold answer for a 0.12 first frame. | Do not rely on it. | WP1 |
| 4 | `send_credit.rs` and `outbound_budget.rs` semantics. | Subsumed by stream credit. | WP3 |
| 5 | The DO isolate memory and CPU limits. | Pool sizes, `server_scratch_bytes` and the migration chunk size are set from measured figures. | Pre, WP5 |
| 6 | Which browsers transfer `RTCDataChannel` to a worker, and which lack `SharedWorker`. | Window hosting; single-window mode. | WP7 |
| 7 | Whether the 0.12 instance-channel envelope treats a higher build as "newer, reload". | Keep the `reload-required` sender for one release. | WP7 |
| 8 | Workspace-types versioning: whether the workspace protocol is gated by the SDK version. | New fields ship behind the same floor. | WP5 |
| 9 | Whether the PQ OPRF factor fits HELLO/CHALLENGE. | A fifth STAGE0 message for that factor. | WP2 |
| 10 | Whether both server builds fit one Worker as two DO classes. | A second Worker script with per-tenant routing. Cohort flipping is required either way. | WP5 |
| 11 | How the page is served per tenant, so a tenant's page build follows its protocol flag. | The Worker selects the asset directory by the flag. | WP5 |
| 12 | Whether the 0.12 enrol path can be driven by the page under a live session (in-page and installed-agent), and whether 0.12 enrolment replaces `p2p_signing_key`. | If it cannot: enrol at the flip on `LegacyResume`, with legacy keys linked then. | WP-A |
| 13 | Whether IndexedDB strict durability is available and affordable on every target browser. | Larger reservation blocks; treat every start as a possible rollback. | WP6 |
| 14 | Whether `citadel-multipath`'s sealed plaintext already carries a sender signature. | Add `frame_sig` as specified. | WP6 |
| 15 | Whether an OPRF output is available to the client after step-up, to derive `approval_key`. | Derive it from the password-factor KEM key of that step-up; every device stores it for the current `auth_epoch`. | WP2 |
| 16 | Whether a group epoch secret is exported to members, for `seat/possession`. | Owner-verified claims, with the seat queue covering the wait. | WP4 |
| 17 | Whether a separate Durable Object survives the restore procedures in use, for the incarnation counter. | The operator's restore runbook sets the incarnation explicitly. | WP5 |
| 18 | Whether peer-group content is end-to-end against the server. | Treat as not readable by the server; the seat design holds either way. | WP4 |
| 19 | Every file:line in [removals.md](removals.md) against current master. | Confirm before deleting. | Each WP |

## Known not to be covered

- A per-device-pair asynchronous ratchet inside the log envelope (would restore per-message
  forward secrecy for chat).
- Deniable message authentication.
- Group reading on non-holder devices beyond what 0.12 does.
- Sibling reordering in the tree (fractional indexing) and canvases: no feature exists to
  serve yet.
- Deletion of the 0.12 IndexedDB databases and the one-release shims: scheduled for 0.14.

## Holes still open

None from the three review rounds is open without a closure or a stated default. The limits
that design cannot close are in [security.md](security.md) §13.4. The whole-design hole hunt
over the integrated code (gate G4 in [implementation-plan.md](implementation-plan.md)) is
expected to find more; they are appended to [hole-hunt-log.md](hole-hunt-log.md).
