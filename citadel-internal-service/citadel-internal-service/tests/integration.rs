//! Every integration test of citadel-internal-service, in ONE test binary.
//!
//! Each file under tests/ used to be its own binary, and each binary linked the agent and the SDK
//! with their debug info: about 120 copies of the same code. On a hosted ubuntu runner that was
//! 106 GB of target/ (agent run 47841595659), and the job that added code ran out of disk
//! (#195, job 146823451805). One binary links them once. nextest still runs every test in a
//! process of its own, so a test sees no state another left behind.
//!
//! A new test file is a `mod` line here (Cargo.toml sets autotests = false, so a file that is not
//! listed is not compiled; the `listed` test below fails if one is missing).

// The shared test crate, under the name the support modules reach it by (crate::common).
use citadel_internal_service_test_common as common;

// The support modules, declared once under the names the tests and each other use. Each test
// uses a part of them, as before, when every file declared them under allow(dead_code).
#[allow(dead_code)]
#[path = "agent_mailbox_support/mod.rs"]
mod agent_mailbox;
#[allow(dead_code)]
#[path = "agent_process_support/mod.rs"]
mod agent_process;
#[allow(dead_code)]
#[path = "app_session_support/mod.rs"]
mod app;
#[allow(dead_code)]
mod c2s_route_support;
#[path = "carried_contact_support/mod.rs"]
mod carried;
#[allow(dead_code)]
mod device_mailbox_support;
#[allow(dead_code)]
#[path = "updater_fakes/mod.rs"]
mod fakes;
#[allow(dead_code)]
#[path = "handover_support/mod.rs"]
mod handover;
#[allow(dead_code)]
#[path = "held_account_support/mod.rs"]
mod held_account;
#[allow(dead_code)]
#[path = "identity_support/mod.rs"]
mod identity;
#[allow(dead_code)]
#[path = "late_resume_support/mod.rs"]
mod late_resume;
#[allow(dead_code)]
mod mailbox_support;
#[allow(dead_code)]
mod many_accounts_support;
#[allow(dead_code)]
#[path = "device_pairing_support/mod.rs"]
mod pairing;
#[allow(dead_code)]
#[path = "peer_file_support/mod.rs"]
mod peer_file;
#[allow(dead_code)]
#[path = "reconnect_support/mod.rs"]
mod reconnect;
#[allow(dead_code)]
#[path = "removal_support/mod.rs"]
mod removal;
#[allow(dead_code)]
#[path = "server_restart_support/mod.rs"]
mod restart;
#[allow(dead_code)]
#[path = "supervisor_support/mod.rs"]
mod supervised;
#[allow(dead_code)]
#[path = "server_host_support/mod.rs"]
mod support;
#[path = "taken_over_support/mod.rs"]
mod taken_over;
#[allow(dead_code)]
// Unix-only (libc on raw socket fds). Its one user, a_call_survives_a_lost_direct_path, is
// #![cfg(unix)]; as a binary of its own that gate kept this out of the Windows build, and
// declared here without it, it broke that build (agent check 147257479270).
#[cfg(unix)]
#[path = "udp_sockets_support/mod.rs"]
mod udp_sockets;
#[allow(dead_code)]
#[path = "wt_upgrade_support/mod.rs"]
mod wt_upgrade;

// The tests, one module per file.
mod a_browser_file_is_staged_in_chunks_and_sent;
mod a_browser_payload_is_removed_when_its_transfer_ends;
mod a_call_after_a_hang_up_starts;
mod a_call_belongs_to_one_window;
mod a_call_on_a_link_without_udp_still_starts;
mod a_call_starts_over_the_relay_when_no_direct_path_forms;
mod a_call_survives_a_lost_direct_path;
mod a_chat_level_change_reconnects_at_the_new_level;
mod a_claimed_window_signs_in_before_it_adds_a_device;
mod a_contact_whose_link_resumed_can_be_called;
mod a_contact_whose_link_resumed_is_listed_again;
mod a_contact_whose_resume_nobody_answers_is_dialled_again;
mod a_crossed_open_after_registering_keeps_its_channel;
mod a_damaged_account_stays_with_the_browser;
mod a_deleted_account_takes_its_conversations_with_it;
mod a_deleted_accounts_card_goes_too;
mod a_deletion_in_the_browser_is_noted;
mod a_deletion_note_waits_for_an_account_in_use;
mod a_device_joins_a_human_check_workspace;
mod a_device_joins_by_pairing;
mod a_device_offline_receives_its_mailbox;
mod a_device_takes_over_as_primary;
mod a_devices_wake_key_is_certified;
mod a_dial_after_an_accept_still_connects;
mod a_dialled_peer_is_reported_before_its_path_changes;
mod a_dropped_link_tells_its_windows_its_peers_are_gone;
mod a_frame_waiting_for_a_window_survives_a_switch;
mod a_give_up_leaves_the_vpns_block;
mod a_give_up_nobody_heard_is_reported;
mod a_group_invite_waits_for_a_closed_tab;
mod a_group_passes_on_and_holds_mail;
mod a_handed_over_account_is_sealed_again_here;
mod a_held_session_goes_to_its_token;
mod a_held_session_stays_held_by_an_agent_that_keeps_its_sessions;
mod a_held_sessions_token_is_as_good_as_its_window;
mod a_key_protected_session_resumes_after_its_server_restarts;
mod a_large_file_kept_for_a_peer_opens_after_an_update;
mod a_late_resume_leaves_its_session_up;
mod a_left_group_can_be_joined_again;
mod a_leftover_copy_is_paired_again;
mod a_leftover_copy_is_refused_without_a_key_prompt;
#[cfg(feature = "vpn")]
mod a_lent_line_ends_with_a_server_that_names_no_key;
mod a_member_who_stops_acknowledging_is_woken_once;
mod a_members_app_grant_is_their_own;
mod a_page_keeps_the_sessions_it_signed_in;
mod a_paired_device_comes_back_by_itself;
mod a_path_change_reaches_an_open_network_view;
mod a_peer_connections_vpn_datagrams_survive_a_call;
mod a_peer_disconnect_reaches_both_sessions;
mod a_peer_the_agent_dials_can_carry_a_call;
mod a_policy_change_reaches_every_device;
mod a_pulled_file_can_be_sent_on;
mod a_pulled_file_is_read_into_the_page;
mod a_reconnect_meets_only_the_pinned_server;
mod a_reconnect_takes_the_servers_current_policy;
mod a_recovered_account_is_the_account;
mod a_recovery_comes_back_after_a_reload;
mod a_recovery_is_admitted_twice;
mod a_redial_that_fails_is_dialled_again;
mod a_registration_needs_a_recovery_phrase;
mod a_registration_never_overwrites_another_servers_account;
mod a_relayed_call_crosses_a_datagram_pair;
mod a_relayed_peers_sign_out_reaches_the_other_side;
mod a_reloaded_page_pairs_over_its_copy;
mod a_removal_made_while_the_agent_was_off;
mod a_removed_account_is_gone_from_this_agent;
mod a_removed_account_leaves_nothing_to_the_next;
mod a_request_to_someone_offline_waits_for_them;
mod a_restarted_agent_is_given_its_sessions_back;
mod a_restarted_agent_links_again_at_its_first_dial;
mod a_restarted_server_costs_no_wait_for_a_page;
mod a_revfs_key_is_derived_for_an_ipv6_server;
mod a_revfs_object_opens_after_an_agent_restart;
mod a_second_window_opens_a_session_a_key_opened;
mod a_server_link_heals_before_the_agent_signs_in_again;
mod a_session_lists_the_groups_it_is_in;
mod a_session_upgrades_onto_webtransport;
mod a_shown_account_is_shown_until_it_ends;
mod a_sign_in_after_a_sign_out_mid_message;
mod a_sign_in_displaces_the_servers_stale_session;
mod a_sign_in_window_pairs_and_withdraws;
mod a_sign_out_outlives_a_restart;
mod a_sign_out_waits_for_its_own_answer;
mod a_sign_out_works_with_the_server_unreachable;
mod a_signed_in_device_is_listed_before_any_send;
mod a_simultaneous_open_keeps_one_channel;
mod a_takeover_leaves_word_in_each_account;
#[cfg(all(unix, feature = "vpn"))]
mod a_vpn_turned_off_by_hand_stays_off_for_a_start_up_file;
mod account_records_are_lent_and_listed;
mod account_records_go_to_who_shows_the_account;
mod account_server_host;
mod accounts_come_back_to_the_installed_agent;
mod agent_conversation_store;
mod agent_hosted_ilm;
mod an_accepted_chat_file_is_read_into_the_page;
mod an_acceptor_can_join_a_group;
mod an_account_begun_again_on_a_device;
mod an_account_held_here_is_not_begun_again;
mod an_account_reports_the_level_it_can_sign_in_at;
mod an_account_signs_in_after_its_server_restarts;
mod an_account_taken_over_waits_for_its_page;
mod an_account_that_differs_is_left_out_alone;
mod an_account_with_no_window_is_reachable;
mod an_accounts_records_in_the_shared_store_are_its_own;
mod an_agent_messenger_reaches_every_device;
mod an_agent_signs_in_over_webtransport;
mod an_app_session_ends_with_its_permission;
mod an_app_session_needs_its_identity_once;
mod an_app_session_reconnects_under_its_cid;
mod an_identity_account_pins_its_server;
mod an_invitation_wakes_a_sleeping_member_once;
mod an_old_page_gives_a_session_back_twice;
#[cfg(feature = "vpn")]
mod an_unattended_exit_gives_its_server_its_identity;
mod browser_uploads_use_their_configured_root;
mod connect_names_its_server;
mod connection_supervisor;
mod each_reconnect_attempt_is_told;
mod each_way_to_show_an_account;
mod every_account_signs_its_p2p_exchanges;
mod every_device_of_an_account_receives_a_message;
mod every_gated_request_gets_an_answer;
mod file_transfer;
mod group_chat;
mod group_delivery_after_takeover;
mod group_membership_after_reconnect;
mod group_ownership_after_reconnect;
mod group_stale_membership;
mod hosted_ilm_survives_a_reconnect;
mod intra_kernel;
mod media_open;
mod multi_window_attach;
mod multi_window_deregister;
mod multi_window_fan_out;
mod native_notices;
mod one_agent_serves_many_accounts_at_once;
mod only_the_agent_writes_conversation_records;
mod opening_an_identity_shows_no_account;
mod orphan_sessions;
mod over_websocket_endpoint;
mod peer_list;
mod peer_notifications_are_not_broadcast;
mod peer_security_level;
mod peer_turn;
mod peer_turn_accept;
mod pq_account_recovery;
mod pq_sign_in_admission;
mod pq_sign_in_admission_challenge;
mod pq_sign_in_challenge;
mod pq_sign_in_keys;
mod pq_sign_in_management;
mod pq_sign_in_password;
mod pq_sign_in_reconnect;
mod pq_sign_in_recovery;
mod pq_sign_in_windows;
mod psk_retry_after_failure;
mod regenerating_the_phrase_rekeys_the_files;
mod send_file_without_a_filesystem_backend;
mod server_reconnect;
mod server_still_holds_the_session;
mod service;
mod session_takeover;
mod the_agent_says_which_transfers_it_holds;
mod the_c2s_suites_hold_on_every_route;
mod the_network_view_shows_peers_and_holds_pins;
mod the_phrase_recovers_the_files;
mod the_phrase_recovers_the_groups;
mod the_saved_accounts_list_keeps_its_own_fields;
mod the_tray_switch_changes_each_accounts_volunteer_mode;
mod the_unattended_account_is_registered_once;
mod this_computers_figures_are_for_a_page;
mod transfer_ticks_name_their_request;
mod two_dials_of_one_contact_take_turns;
mod unattended_agents_reach_each_other_and_carry_vpn;
mod updater_engine;
mod updater_install_refusals;
mod updater_launch_settings;
mod updater_platforms;
mod updater_signature;
mod updater_signed_in;
mod updater_watchdog;
mod vpn_roles_cross_both_connection_kinds;
mod what_an_account_received_goes_with_it;
mod what_was_said_in_another_account_stays_out;
mod workspace_turn_probe;

/// Every file under tests/ is a module above: with autotests off, one left out would silently
/// never compile, let alone run.
#[test]
fn every_test_file_is_listed() {
    let listed: std::collections::BTreeSet<&str> = include_str!("integration.rs")
        .lines()
        .filter_map(|l| l.strip_prefix("mod ").and_then(|l| l.strip_suffix(';')))
        .collect();
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    let missing: Vec<String> = std::fs::read_dir(&dir)
        .expect("tests/ is readable")
        .map(|e| {
            e.expect("a tests/ entry")
                .file_name()
                .to_string_lossy()
                .into_owned()
        })
        .filter_map(|n| n.strip_suffix(".rs").map(str::to_owned))
        .filter(|n| n != "integration" && !listed.contains(n.as_str()))
        .collect();
    assert!(
        missing.is_empty(),
        "tests/ files not listed in tests/integration.rs: {missing:?}"
    );
}
