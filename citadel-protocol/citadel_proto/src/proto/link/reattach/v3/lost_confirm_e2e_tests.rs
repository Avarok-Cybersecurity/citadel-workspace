//! A resume whose path dies between its client reading the answer and the server reading the
//! confirmation, end to end over the in-crate rig. The client moved its chain on the answer; the
//! server read no confirmation. The next heal is over the link the server answered with, and the
//! session lives. Gates hold the frames that decide each order, so every run takes the same one.

use super::frame::MAGIC_V3;
use super::migrate_freeze_e2e_tests::{agree, chain, migrate, migrated, rekey, settles};
use super::overlap_e2e_tests::{heals, holding, lives};
use super::rig::Rig;
use super::rig_gate::{GateProxy, HoldAt};
use super::rotation::RESUME_CHALLENGE;
use crate::proto::packet::packet_flags::cmd::primary::KEEP_ALIVE;
use citadel_io::tokio;

/// What a rotation's link starts with on the wire: its header's two command bytes.
const NEXT_LINK: &[u8] = &[KEEP_ALIVE, RESUME_CHALLENGE];

/// The next resume through `gate` is answered, and its client's confirmation is held there.
async fn confirmation_held(rig: &Rig, gate: &GateProxy) {
    holding(&gate.down, "the resume's answer").await;
    let before = rig.client_link_index();
    gate.up.hold_once(MAGIC_V3);
    gate.down.open();
    holding(&gate.up, "the confirmation").await;
    rig.until("the client moved on", |rig| {
        rig.client_link_index() > before
    })
    .await;
}

/// The heal of a dropped path loses its confirmation with its path. The rig's gate stays in place.
async fn heal_loses_its_confirmation(rig: &mut Rig, gate: &GateProxy) {
    gate.down.hold_once(MAGIC_V3);
    gate.cut();
    confirmation_held(rig, gate).await;
    heals(rig).await;
    gate.cut();
}

async fn gated() -> (Rig, u64, GateProxy) {
    let gates = Some((HoldAt::Nothing, HoldAt::Nothing));
    let (mut rig, n) = settles(Rig::started(gates).await).await;
    let gate = rig.gate.take().expect("a gated rig");
    (rig, n, gate)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_heal_after_a_lost_confirmation_keeps_the_session() {
    let (mut rig, n, gate) = gated().await;
    heal_loses_its_confirmation(&mut rig, &gate).await;
    heals(&mut rig).await;
    lives(rig, n + 2).await;
}

/// A rekey moved the server's chain to its own link `n + 1`, which the client never read, so the
/// lost resume was over link `n` and the two ends' links `n + 1` differ.
#[tokio::test(flavor = "multi_thread")]
async fn a_heal_after_a_lost_confirmation_and_an_unread_rotation_keeps_the_session() {
    let (mut rig, n, gate) = gated().await;
    gate.down.hold_once(NEXT_LINK);
    rekey(&rig).await;
    holding(&gate.down, "the rekey's link").await;
    assert_eq!(chain(&rig), (n + 1, Some(n), false));
    assert_eq!(rig.client_link_index(), Some(n));
    heal_loses_its_confirmation(&mut rig, &gate).await;
    heals(&mut rig).await;
    rig.until("both ends agree", agree).await;
    let n = chain(&rig).0;
    lives(rig, n).await;
}

/// A migrate's confirmation is lost with its new path, to which its client had moved; the rekey it
/// held then moves the server's chain to its own link `n + 1`. The client heals at once, and that
/// heal is held until the server's chain moved, which it would move on again.
#[tokio::test(flavor = "multi_thread")]
async fn a_heal_after_a_migrates_lost_confirmation_keeps_the_session() {
    let held = Some((HoldAt::Prefix(MAGIC_V3), HoldAt::Nothing));
    let (mut rig, n) = settles(Rig::started(held).await).await;
    let healing = rig.gate.take().expect("a gated rig");
    let gate = GateProxy::start(rig.server_addr, HoldAt::Nothing, HoldAt::Prefix(MAGIC_V3)).await;
    migrate(&rig, &gate).await;
    holding(&gate.down, "the migrate's answer").await;
    rekey(&rig).await;
    rig.until("the server held the rekey", |rig| chain(rig).2)
        .await;
    confirmation_held(&rig, &gate).await;
    gate.cut();
    assert!(migrated(&mut rig).await.is_err(), "it never committed");
    holding(&healing.up, "the heal's resume").await;
    rig.until("the held rekey moved the chain", |rig| {
        chain(rig) == (n + 1, Some(n), false)
    })
    .await;
    assert_eq!(rig.client_link_index(), Some(n + 1), "the migrate's link");
    healing.up.open();
    heals(&mut rig).await;
    rig.until("both ends agree", agree).await;
    let n = chain(&rig).0;
    lives(rig, n).await;
}
