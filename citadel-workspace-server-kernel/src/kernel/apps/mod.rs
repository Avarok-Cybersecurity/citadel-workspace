//! Citadel Apps: the kernel's decisions about installs, pure.
//!
//! `rules` says which permission each capability and each apps action takes, what an installer
//! may grant, and what a call may do now (the intersection of the install's grant, what the
//! installer may still grant, what the acting member holds, and where the install reaches).
//! `audience` says who an app's audience admits and whether an install's scope stays inside it.
//!
//! `install` and `update` decide installs and updates from a verified listing, `md_header` the
//! required-apps header, `artifact` what an artifact chunk must be, `facts` what the handler
//! gathers for them, `records` what is stored; `fetcher` is the host capability that fetches
//! artifacts by URL.
//!
//! The app runtime's server side: `storage` the named backends' namespaces and limits;
//! `egress` server egress (`net.server`) over the host's `EgressFetcher`; `usage_meter` the port
//! egress and relay bytes are reported to (not wired to any plan's billing);
//! `ihttp_relay` and `ihttp_flow` the internal-HTTP relay's advertisements, streams and flow,
//! `ihttp_audit` its audit line, `ihttp_routes` the digest an advertisement names its route
//! table by.
//! `host_net` what a member's agent may let an install reach from the member's machine.
//!
//! No I/O: the request handler (`command_processor::apps`) gathers the facts (permissions,
//! roles, node views, members) and applies what these decide; the store is
//! `kernel::transaction::apps_store`.

pub mod artifact;
pub mod asks;
pub mod audience;
pub mod auto_update;
#[cfg(any(test, feature = "ci-first-party-root"))]
pub mod ci_first_party_root;
pub mod consent_default;
pub mod egress;
#[cfg(not(target_family = "wasm"))]
pub mod egress_native;
pub mod egress_port;
pub mod facts;
pub mod fetcher;
#[cfg(not(target_family = "wasm"))]
pub mod fetcher_native;
/// The apps every workspace is provisioned with, and the releases this server embeds for it.
pub mod first_party;
pub mod first_party_bundles;
pub mod host_net;
pub mod ihttp_adverts;
pub mod ihttp_audit;
pub mod ihttp_flow;
pub mod ihttp_relay;
pub mod ihttp_relay_end;
pub mod ihttp_relay_types;
pub mod ihttp_routes;
pub mod install;
pub mod md_header;
pub mod peer_limiter;
pub mod peer_rules;
pub mod records;
pub mod registry_authority;
#[cfg(test)]
mod registry_authority_tests;
pub mod reviews;
pub mod rules;
pub mod storage;
pub mod storage_authored;
pub mod storage_entitlement;
pub mod storage_notice;
pub mod storage_write;
pub mod update;
pub mod usage_meter;

#[cfg(test)]
mod artifact_tests;
#[cfg(test)]
mod asks_limits_tests;
#[cfg(test)]
mod asks_tests;
#[cfg(test)]
mod audience_tests;
#[cfg(test)]
mod auto_update_tests;
#[cfg(test)]
mod chat_scope_tests;
#[cfg(test)]
mod chat_storage_tests;
#[cfg(test)]
mod effective_tests;
#[cfg(test)]
mod egress_in_flight_tests;
#[cfg(all(test, not(target_family = "wasm")))]
mod egress_native_tests;
#[cfg(test)]
pub(crate) mod egress_tests;
#[cfg(test)]
mod first_party_key_tests;
#[cfg(test)]
mod ihttp_adverts_tests;
#[cfg(test)]
mod ihttp_corpus;
#[cfg(test)]
mod ihttp_corpus_cases;
#[cfg(test)]
mod ihttp_corpus_tests;
#[cfg(test)]
mod ihttp_flow_corpus_tests;
#[cfg(test)]
mod ihttp_relay_hardening_tests;
#[cfg(test)]
mod ihttp_relay_tests;
#[cfg(test)]
mod install_tests;
#[cfg(test)]
mod kernel_advertise_tests;
#[cfg(test)]
mod kernel_artifact_tests;
#[cfg(test)]
mod kernel_asks_tests;
#[cfg(test)]
mod kernel_authored_quota_tests;
#[cfg(test)]
mod kernel_authored_tests;
#[cfg(test)]
mod kernel_auto_update_tests;
#[cfg(test)]
mod kernel_call_backend_tests;
#[cfg(test)]
pub(crate) mod kernel_call_tests;
#[cfg(test)]
mod kernel_chat_first_party_tests;
#[cfg(test)]
mod kernel_chat_store_tests;
#[cfg(test)]
mod kernel_effective_tests;
#[cfg(test)]
mod kernel_first_party_artifact_tests;
#[cfg(test)]
mod kernel_first_party_consent_tests;
#[cfg(test)]
mod kernel_first_party_listed_tests;
#[cfg(test)]
mod kernel_group_chat_member_tests;
#[cfg(test)]
mod kernel_header_tests;
#[cfg(test)]
mod kernel_host_net_grant_tests;
#[cfg(test)]
mod kernel_ihttp_hardening_tests;
#[cfg(test)]
mod kernel_ihttp_tests;
#[cfg(test)]
mod kernel_install_tests;
#[cfg(test)]
mod kernel_lifecycle_tests;
#[cfg(test)]
mod kernel_listing_tests;
#[cfg(test)]
mod kernel_member_tests;
#[cfg(test)]
mod kernel_notice_tests;
#[cfg(test)]
pub(crate) mod kernel_peer_tests;
#[cfg(test)]
mod kernel_provisioned_tests;
#[cfg(test)]
mod kernel_purge_tests;
#[cfg(test)]
mod kernel_release_change_tests;
#[cfg(test)]
mod kernel_reviews_tests;
#[cfg(test)]
mod kernel_scope_tests;
#[cfg(test)]
mod kernel_session_grant_tests;
#[cfg(test)]
mod kernel_session_tests;
#[cfg(test)]
mod kernel_storage_hardening_tests;
#[cfg(test)]
mod kernel_surface_tests;
#[cfg(test)]
mod kernel_topic_replace_tests;
#[cfg(test)]
mod kernel_update_offer_tests;
#[cfg(test)]
mod kernel_update_reach_tests;
#[cfg(test)]
mod kernel_withdraw_tests;
#[cfg(test)]
mod md_header_tests;
#[cfg(test)]
mod peer_rules_tests;
#[cfg(test)]
mod reviews_tests;
#[cfg(test)]
mod rules_tests;
#[cfg(test)]
mod runtime_wire_calls;
#[cfg(test)]
mod runtime_wire_fixture_tests;
#[cfg(test)]
mod runtime_wire_frames;
#[cfg(test)]
mod runtime_wire_relay;
#[cfg(test)]
mod storage_authored_tests;
#[cfg(test)]
mod storage_tests;
#[cfg(test)]
mod storage_write_tests;
#[cfg(test)]
mod test_facts;
#[cfg(test)]
pub(crate) mod test_ihttp;
#[cfg(test)]
pub(crate) mod test_manifests;
#[cfg(test)]
pub(crate) mod test_runtime;
#[cfg(test)]
pub(crate) mod test_support;
#[cfg(test)]
pub(crate) mod test_updates;
