# Failure and recovery

Part of the [0.13 design](README.md). Covers §14. Every row names the outcome a user or
operator can observe; none ends in a silent stuck state.

## Handshake and credentials

| Failure | Outcome |
|---|---|
| Crash mid-handshake | Nothing durable was written. |
| Lost SYN_ACK | The same nonce's replay returns the cached SYN_ACK. |
| SYN limiter overflow | `SynRetry` with a cookie; never a silent drop. |
| Bundle rotated away, or lost | `BundleUnknown`, then bootstrap admission with the password; the replica keeps its identity. |
| Two replicas step up at once | One rotates the bundle; the other adopts it. |
| Lost `SUCCESS` carrying a credential | The replaced credential is accepted again until the new one is first presented. |
| Password changed | Every device signs in once; device keys and mail keys are replaced; a copy is locked out. |
| Primary lost | Recovery writes a `Reset`; peers see one key-change notice. |

## Edges, carriers and streams

| Failure | Outcome |
|---|---|
| Network drop | Held, then reattach: propose, accept with challenge, confirm; control journal first. |
| Lost reattach or re-root message | Retry with a higher target; a nonce-bound refusal names the current epoch. |
| Control frame lost at a carrier swap | Re-sent from the control journal; idempotent by packet id. |
| Rekey round stuck | Aborted at the round deadline on both ends. |
| Both ends re-root at once | `Low` commits first. |
| Node restart | New edge by `NodeCredential`, superseding the old one. |
| Both directions of a byte pipe saturated | Control is exempt and acknowledged. |
| High-RTT or long-idle link | Startup and probing reach the link rate. |
| Peer never acknowledges | Journal capped per stream; only that stream stalls. |
| Slow consumer on any stream | Only that stream stops. |
| wt-edge DO leg slow | Backpressure to the client; the session survives. |
| RTC host tab frozen | Relay first; a visible window takes over. |
| Window closed during a call | The node ends that window's calls. |

## Stores, replicas and windows

| Failure | Outcome |
|---|---|
| Store crashed and lost its last commits | `ReplicaRolledBack`: new `ReplicaId`, re-author, `SyncDebt`, local notice. |
| Store copied | Restricted until confirm; a divergent chain or two live presenters proves it; alarm on every device. |
| Duplicate Tab, frozen or not | The newcomer gets a fresh `WindowId` and slots. |
| Tab dies before a clock is persisted | The strict reservation puts the resume above anything sent. |
| Browser storage wiped | The dead replica is retired on idleness or removed by the owner. |

## Log and delivery

| Failure | Outcome |
|---|---|
| Log gap | Durable `SyncDebt`. |
| Entry sealed to a key this replica lacks | `ParkedEntry` and `KeyDebt`; a sibling wraps, or replica sync covers it. |
| Every holder of a mail-key epoch is gone | `MailKeyLost`; senders get `Expired` and re-seal. |
| A recipient device asleep for weeks | Still sealed to; or dormant and skipped while a sibling receives, then covered by `SyncDebt`. |
| Frame arrives before its directory entry | Parked durably. |
| Forged frame appended by the server | Signature fails; it occupies no id; the real frame is applied. |
| Recipient replaced a device mid-send | `RosterStale`; re-seal. |
| Own-copy append refused | `own_settled` stays false and is retried. |
| Entry expires unread, or is refused | `Expired` or `FrameRefused` reaches the sender. |

## Server

| Failure | Outcome |
|---|---|
| DO eviction | Redial with jitter; log, directory and seats survive. |
| DO memory fragmented | Drain and restart with `ServerRestarting`. |
| Server storage restored | New incarnation; chains re-adopted from clients; no alarm; `SyncDebt`. |
| Wrap secret wrong or missing | No carrier admitted; named alarm; nothing overwritten. |
| DO reset mid-migration | The pass resumes from its step marker. |
| Account at the edge cap | Supersede, replace, Held eviction, probe, then a `Manage` edge. |
| Tenant at its carrier cap | Reattach replaces in place; step-up draws from the reserve. |
| Bulk tree change | One coalesced `Resync`; delta fetch with jitter. |

## Groups

| Failure | Outcome |
|---|---|
| Seat holder offline | Key material waits in the log; after `seat_idle` a sibling rejoins. |
| Crash or foreign commit during a seat transfer | The transfer aborts; the old holder resumes with the queued material. |

## Rollout

| Failure | Outcome |
|---|---|
| Fault found in a flipped cohort | Later cohorts stay on 0.12; that tenant is fixed forward, or flipped back if it has no marker. |
| An installed agent is still on 0.12 when its tenant flips | The page runs the account in-page as a separate replica, with a banner; the agent updates later. |
| A self-hosted server stays on 0.12 after its user's agent updated | The account is parked, not removed; the native surface offers the bridge agent. |
| A browser never loaded Phase A | One password entry; the server key is pinned on first use with a notice. |

## Durable debts

Three records exist so that a cursor can move without losing anything (I13). Each is written in
the same store transaction as the cursor move, resumed at every start and on every sibling
presence change, and shown to the user while open.

| Record | Written when | Cleared by |
|---|---|---|
| `SyncDebt { from, to, since, ackers }` | `LogGap`; dormancy skip; rollback; a non-inheriting replica at migration | A replica-sync merge covering the range, or a reported loss if no sibling can ever cover it. |
| `ParkedEntry { reason }` | A frame whose directory tail or mail key is missing | The tail or key arriving; then the entry is applied. |
| `KeyDebt { device, epoch }` | An entry sealed to an epoch this replica lacks | A sibling's wrap, replica sync, or `MailKeyLost`. |
