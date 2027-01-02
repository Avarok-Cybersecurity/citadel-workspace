//! Reattach v3: zero-RTT session resumption (`docs/plans/zero-rtt-resumption/`). The core: the
//! challenge chain, the wire types, the rate bucket, the server's admission rule, and the proof and
//! signature. Wiring it
//! to the session, the connect SUCCESS and the swap follows.

pub(crate) mod admission;
pub(crate) mod admit_session;
pub(crate) mod answer;
pub(crate) mod bucket;
pub(crate) mod chain;
pub(crate) mod client;
mod excuses;
pub(crate) mod frame;
pub(crate) mod given_up;
pub(crate) mod heal;
pub(crate) mod key;
pub(crate) mod linger;
pub(crate) mod migrate;
pub(crate) mod p2p;
pub(crate) mod rotation;
pub(crate) mod serve;
mod serve_migrate;
pub(crate) mod server;
pub(crate) mod swap_frame;
pub(crate) mod theft;
pub(crate) mod transcript;
pub(crate) mod wire;
pub(crate) mod zero_rtt;

#[cfg(test)]
mod admission_first_unknown_tests;
#[cfg(test)]
mod admission_fixture;
#[cfg(test)]
mod admission_freeze_tests;
#[cfg(test)]
mod admission_given_up_tests;
#[cfg(test)]
mod admission_life_tests;
#[cfg(test)]
mod admission_lost_confirm_tests;
#[cfg(test)]
mod admission_order_tests;
#[cfg(test)]
mod admission_tests;
#[cfg(test)]
mod answer_tests;
#[cfg(test)]
mod chain_tests;
#[cfg(test)]
mod frame_tests;
// The two-node rig spawns each node's future on the multi-threaded runtime. Single-threaded, a
// node's state is Rc-based and runs in a LocalSet that these tests never enter, so the rig and its
// end-to-end tests build only with `multi-threaded` (the single-threaded test step failed to
// compile on `tokio::spawn` of a non-Send RuntimeFuture).
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod key_after_refusal_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod late_resume_ack_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod late_resume_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod lost_confirm_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod migrate_freeze_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod migrate_tamper_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod overlap_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod overlap_late_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod resume_order_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod rig;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod rig_gate;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod rig_proxy;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod server_look_e2e_tests;
#[cfg(all(
    test,
    feature = "localhost-testing",
    feature = "multi-threaded",
    not(target_family = "wasm")
))]
mod theft_e2e_tests;
#[cfg(test)]
mod transcript_tests;
