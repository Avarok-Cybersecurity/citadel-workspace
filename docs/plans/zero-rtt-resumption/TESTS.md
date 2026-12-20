# Proofs (item 10)

## How the tests are built

- **Pure logic first.** The admission rule, the window, the epoch bookkeeping and the cutover
  state machine stay pure, as `ReattachHolds` is today: the caller supplies the time, the token
  and the proof check. That makes every refusal reachable from a unit test without mocks (SBIO).
- **End to end.** Tests run two real nodes over real streams in `citadel_sdk/tests/it/`, alongside
  `a_session_survives_its_link_being_cut.rs` and `the_c2s_journal_resends_what_a_cut_lost.rs`.
  Cuts use the existing test path-cutter. Clocks use the existing `link::clock`.
- **Every test has a negative control.** A control is a one-line mutation of production code that
  must turn the test red, so the test is shown to discriminate. Controls are applied and reverted
  by a script that checks they did both (memory: negative controls can destroy the fix; restoring
  must bump mtime). They are never committed.

## A. Binding and replay (items 1, 9: T1–T5)

| # | Test | Negative control |
|---|---|---|
| A1 | `a_resume_replayed_on_another_path_never_commits`: capture C's `Resume` and replay it on a second path that C does not hold; S's pipe stays on C's paths, and C's own path commits | commit at admission instead of on `RESUME_CONFIRM`: the replayed path takes the pipe |
| A2 | `a_diverted_redial_loses_nothing`: withhold C's path, replay its frames on an attacker path, then let C retry; every frame arrives exactly once | consume the challenge on admission: C's retry is refused `UnknownEpoch` |
| A3 | `a_resume_bound_to_another_tls_connection_is_refused` (phase 2, native TLS and QUIC): a proof with path A's exporter is presented on path B and refused at step 5, with no AEAD call made (counted) | leave `transport_binding` out of the comparison |
| A4 | `a_tampered_count_in_a_resume_is_refused` (F1) | build the transcript the v2 way (cid, attempt, token, version): the tampered `received` is admitted and a frame is lost. Run against v2 too, this is the regression proof of F1. |
| A5 | `a_tampered_resumed_answer_is_ignored` (F2): flip `received` in `Resumed`, and C refuses to resend | send `Resumed` unsealed, as in v2: C double-sends, and S's count shows a duplicate |
| A6 | `a_forged_unsealed_refusal_does_not_end_a_held_session`: C tries another path, or signs in with its token | end the session on any `Refused` |

## B. Single use, rotation, theft (item 2: T2, T6, T15)

| # | Test | Negative control |
|---|---|---|
| B1 | `a_committed_challenge_cannot_be_used_twice` | skip the consumed-epoch check |
| B2 | `a_new_proof_over_a_consumed_challenge_ends_the_session_as_theft`: clone C's state before the commit, then resume from the clone | alarm only on exact replays |
| B3 | `an_exact_replay_of_a_committed_resume_raises_no_alarm` | alarm on any consumed-epoch presentation |
| B4 | `a_lost_resumed_answer_does_not_look_like_theft`: drop `Resumed`, C retries with the same epoch, and the retry commits | consume at admission |
| B5 | `the_challenge_rotates_on_every_rekey`: force N rekeys and see N new epochs. The old epoch is accepted until the ACK passes its successor's frame, then refused. | rotate only at connect; and, separately, retire the old epoch at send instead of at ACK (an honest resume during the gap is refused) |
| B6 | `two_racing_resumes_commit_once` | allow two tentative paths |

### Challenge chain (owner decision, CRYPTO.md §3)

| # | Test | Negative control |
|---|---|---|
| B7 | `the_next_challenge_is_the_kdf_of_its_inputs`: the link both ends derive equals the SHA3-256 of the domain, `n+1`, `v`, `c_n`, `r_{n+1}` and `s_v` computed independently in the test, and equals across client and server ratchets | derive the next link from the CSPRNG instead of the chain: the equality fails |
| B8 | `a_challenge_two_links_back_is_refused_as_theft`: advance the chain twice (one resume, one rekey), then present a valid proof over `c_{n-2}`; the result is `TheftSuspected`, the session ends, and the device's PQ resume credential is revoked | treat any known-but-old link as `StaleAttempt` (no alarm); and, separately, keep the session but skip the credential revocation, which the revocation assertion catches |
| B9 | `changing_any_single_chain_input_changes_the_next_link` (proptest over the five inputs: `n`, `v`, `c_n`, `r`, `s_v`): flip one bit of one input, and the output differs. This is the testable form of "knowing `c_n` without `s_v` and `r` does not give `c_{n+1}`". | drop one input from the hash (one control per input: `r`, `s_v`, `c_n`, `n`, `v`); the proptest finds the unchanged output for that input |
| B10 | `a_proof_naming_an_unopened_old_index_is_a_plain_refusal`: a junk proof claiming an old `n` never triggers theft | alarm on the claimed index before the proof opens |

## C. Recency window (item 3: T12)

| # | Test | Negative control |
|---|---|---|
| C1 | `a_proof_sealed_one_version_either_side_of_latest_opens`: Leader and Loser each stop mid-round, via a scripted lost `LeaderCanFinish` | accept the exact latest only: the Loser-ahead case is refused |
| C2 | `a_proof_two_versions_behind_is_refused`, while 32 versions are still held | widen the window to "any held version" (v2) |
| C3 | `an_abandoned_rekey_round_still_refuses` (`RekeyAbandoned`) | drop the `rekey_abandoned` check |

## D. Answer function and signature (items 4, 5: T7, T8, T17)

| # | Test | Negative control |
|---|---|---|
| D1 | `the_answer_matches_its_vectors` (fixed `a`, `b`; the u128 multiply wraps) | use a checked multiply: the overflow vector panics |
| D2 | `a_proof_without_the_session_signing_key_is_refused`: seal with the right ratchet and sign with another key, which models T7 and T8 | verify only the AEAD |
| D3 | `junk_never_reaches_signature_verify`: 10 000 frames with good magic and CID but bad proofs; the verify call counter stays at 0 | verify before the AEAD |
| D4 | `a_signature_from_another_fn_dsa_revision_is_refused_cheaply` (`SchemeMismatch`), and C signs in | ignore `sig_scheme` |
| D5 | `fn_dsa_signs_and_verifies_on_wasm32` (wasm-bindgen-test, browser and node; part of the existing `ci/wasm-*` jobs) | none: this is a platform check, and its control is that the native and wasm signatures cross-verify |

## E. The swap (item 6)

As built (M2): E1 and E7 in `a_session_migrates_without_losing_a_frame.rs`, E2
`an_old_path_lost_mid_migrate_is_rewound.rs`, E3 `a_migrate_never_pauses_traffic.rs`, E4
`a_rekey_across_a_migrate_completes.rs`, E5 `a_relayed_peer_channel_survives_a_migrate.rs` (SDK
`tests/it`); the tampered `CUTOVER` and the freeze races in `v3/migrate_*_e2e_tests.rs`, the merge
in `link/merge_tests.rs`. Each file's header names the control actually run; they differ from the
plan below where the plan's control could not discriminate (E1, E2, E4). E1 and E2 are fixed
cut points over a 60 ms path, not proptests.

| # | Test | Negative control |
|---|---|---|
| E1 | `a_migrated_session_loses_and_duplicates_nothing` (proptest): continuous traffic both ways, migrate at a random frame, every frame numbered; the receiver sees `1..=N` exactly | switch the reader to the new path without waiting for `CUTOVER` |
| E2 | `the_old_path_dying_mid_cutover_rewinds_cleanly` (proptest over the frame at which the old path dies) | drop `REWIND_MARK`, so the receiver reads buffered frames: duplicates or a gap |
| E3 | `a_migrate_never_pauses_traffic`: a 10 ms message cadence over a 300 ms RTT link; the largest inter-arrival gap stays under a bound | break-then-make (end the old path at `Resume`): the gap is at least one RTT |
| E4 | `a_rekey_in_flight_lands_on_both_ends_across_a_migrate` | send no journaled frames across the cutover |
| E5 | `relayed_p2p_follows_its_target_across_a_migrate`: A relays to B through S, B migrates, and nothing is lost | none needed: this covers an already-transparent path. The control is E1's. |
| E6 | `a_redial_sends_data_before_the_answer` (zero RTT): C's first data frame reaches S before `Resumed` reaches C; S skips duplicates by count | send no `resend_from` skip, so S counts frames twice |
| E7 | `the_old_path_closes_with_fin_not_reset` (a TCP observer sees FIN, not RST, within `DRAIN_DEADLINE`) | drop the old stream at commit |
| E8 | `ws_session_upgrades_to_webtransport_through_the_edge`: WS to the server, then migrate via `web_edge` WT, with E1's invariants (extends `c2s_webtransport_route.rs`) | none: integration over A–E |

## F. Neighbours, versions, storage (items 6–8)

| # | Test | Negative control |
|---|---|---|
| F1 | `a_v3_client_heals_with_v2_against_a_0_12_14_server` | send `MAGIC_V3` regardless of the peer's version: the old server misreads it as a key frame and the path dies |
| F2 | `a_0_12_14_client_is_issued_no_challenge_and_heals_with_v2` | issue a challenge to any client |
| F3 | `a_v2_frame_for_a_v3_session_is_refused` (downgrade) | accept v2 for any session |
| F4 | `a_resume_after_the_server_restarted_signs_in_with_the_resume_token` (`NotHeld`; no admission check; the token displaces) | forget the client token on `NotHeld` |
| F5 | `the_challenge_and_signing_key_are_never_persisted` (walk the client backend's byte maps after connect, rotate, resume) | write the challenge through `client_resume_store` |
| F6 | `a_restarted_agent_signs_in_without_zero_rtt` (extends `a_restarted_client_presents_its_stored_resume_token.rs`) | none: a behaviour check |
| F7 | `resume_spam_is_rate_limited_and_never_ends_the_session` | end the session after N refusals |
| F8 | `the_do_routes_a_second_path_to_the_same_object` (tenant-worker vitest plus `wrangler dev`: two WS to `<slug>.work…`, one session) | route by a random id |

## G. Run gates

- `cargo test -p citadel_proto -p citadel_sdk` with `CARGO_BUILD_JOBS=4`, and the wasm jobs from
  `ci/`.
- The parent's integration suite, in full, on the pointer bump (memory: pointer bumps keep full
  integration).
- Before any release: one live run of E8 against a staging tenant, through a relay host.
