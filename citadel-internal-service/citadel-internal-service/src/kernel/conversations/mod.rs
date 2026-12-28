//! An account's 1:1 conversations, kept by the agent (multi-window mw4).
//!
//! The agent is the only writer: every window reads and renders, and asks the
//! agent for every change, which it applies under one lock per conversation and
//! announces as a `ConversationEvent` to every window attached to the session.
//! Two windows can no longer read-modify-write the same page and lose a write,
//! and a message that arrives with no window open is stored all the same.

pub(crate) mod acknowledged;
pub(crate) mod cbor;
pub(crate) mod changes;
pub(crate) mod command;
mod elsewhere;
pub(crate) mod engine;
mod envelope;
mod for_a_window;
pub(crate) mod history_note;
mod inbound;
mod inbound_notice;
pub(crate) mod io;
pub(crate) mod kv;
pub(crate) mod look_overs;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod merge;
mod missed_call;
mod outbound;
mod outbound_more;
mod own_copy;
pub(crate) mod reactions;
mod read_receipts;
mod requests;
mod requests_read;
pub(crate) mod requeue;
pub(crate) mod retention;
pub(crate) mod store;
pub(crate) mod store_lifecycle;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod store_merge;
pub(crate) mod store_mutations;
mod store_read;
mod store_rules;
pub(crate) mod stored;
pub(crate) mod unsent;
pub(crate) mod window_inbox;

pub(crate) use engine::Engine;
pub(crate) use io::ConversationIo;

#[cfg(test)]
pub(crate) mod two_agents;

#[cfg(test)]
#[path = "engine_fake.rs"]
pub(crate) mod engine_fake;
#[cfg(test)]
#[path = "engine_fake_kv.rs"]
pub(crate) mod engine_fake_kv;
#[cfg(test)]
#[path = "engine_tests.rs"]
mod engine_tests;
#[cfg(test)]
#[path = "engine_tests_card.rs"]
mod engine_tests_card;
#[cfg(test)]
#[path = "engine_tests_cleared.rs"]
mod engine_tests_cleared;
#[cfg(test)]
#[path = "engine_tests_delivery.rs"]
mod engine_tests_delivery;
#[cfg(test)]
#[path = "engine_tests_forget.rs"]
mod engine_tests_forget;
#[cfg(test)]
#[path = "engine_tests_held.rs"]
mod engine_tests_held;

#[cfg(test)]
#[path = "engine_tests_elsewhere.rs"]
mod engine_tests_elsewhere;
#[cfg(test)]
#[path = "engine_tests_notices.rs"]
mod engine_tests_notices;
#[cfg(test)]
#[path = "engine_tests_own.rs"]
mod engine_tests_own;
#[cfg(test)]
#[path = "engine_tests_resume.rs"]
mod engine_tests_resume;
#[cfg(test)]
#[path = "engine_tests_scratchpad.rs"]
mod engine_tests_scratchpad;
#[cfg(test)]
#[path = "engine_tests_unsent.rs"]
mod engine_tests_unsent;
