//! A client that doubts its path to the server looks once, end to end over the in-crate rig.

use super::overlap_e2e_tests::{heals, holding, lives};
use super::rig::Rig;
use super::rig_gate::HoldAt;
use crate::proto::link::server_look::look_at_server;
use crate::proto::packet::packet_flags::cmd::primary::KEEP_ALIVE;
use crate::proto::server_probe::PROBE_REPLY;
use citadel_io::tokio;

/// What the server's answer to a probe starts with on the wire.
const ANSWER: &[u8] = &[KEEP_ALIVE, PROBE_REPLY];

/// The path goes silent and nobody hears it end. The host says its network may have changed, which
/// moves nothing (the address is the same) and is a reason to look: the look goes unanswered, and the session is on
/// another path without waiting for anything else to find out.
#[tokio::test(flavor = "multi_thread")]
async fn a_look_the_server_does_not_answer_reopens_the_path() {
    let gates = Some((HoldAt::Nothing, HoldAt::Nothing));
    let (mut rig, n) = super::migrate_freeze_e2e_tests::settles(Rig::started(gates).await).await;
    let gate = rig.gate.take().expect("a gated rig");
    gate.down.hold_once(ANSWER);
    let _ = rig.client.remote.rebind_local().unwrap();
    holding(&gate.down, "the answer to the look").await;
    heals(&mut rig).await;
    // The old path is never heard of again.
    lives(rig, n + 1).await;
}

/// A look that is answered costs a round trip and changes nothing.
#[tokio::test(flavor = "multi_thread")]
async fn a_look_the_server_answers_leaves_the_path_alone() {
    let (rig, n) = super::migrate_freeze_e2e_tests::settles(Rig::start().await).await;
    let session = rig.client_session();
    look_at_server(&session);
    assert!(session.link.reach.is_looking());
    rig.until("the look ended", |_| !session.link.reach.is_looking())
        .await;
    assert!(session.link.reach.is_up());
    assert_eq!(rig.client_link_index(), Some(n), "no path was reopened");
}
