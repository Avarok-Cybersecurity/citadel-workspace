//! A migrate and a heal of one session at the same time, end to end over the in-crate rig. The
//! path is found dead (`SessionLink::repath`) while a migrate waits for its answer, so a heal runs
//! beside it. (A path that ENDS then waits for the migrate instead: `merge`.) Gates hold the frames
//! that decide each order, so every run takes the same one.
//!
//! In every order the session lives, carries messages both ways, and heals again.
//!
//! Control: let `ClientResume::answered` ignore the attempt and the link's index: the three orders
//! whose migrate was superseded end in a refused heal.

use super::admission::FirstUnknown;
use super::chain::Challenge;
use super::frame::MAGIC_V3;
use super::given_up::GivenUp;
use super::migrate_freeze_e2e_tests::{agree, chain, migrate, migrated, settled, settles};
use super::rig::{event, Rig, PATIENCE};
use super::rig_gate::{Gate, GateProxy, HoldAt};
use super::swap_frame::MAGIC_SWAP;
use crate::prelude::*;
use crate::proto::link::Millis;
use citadel_io::tokio;
use futures::StreamExt;

const NEVER: HoldAt = HoldAt::Nothing;
const RESUME: HoldAt = HoldAt::Prefix(MAGIC_V3);

/// How the client's next heal ended, whatever attempts it retried before.
pub(super) async fn heal_ended(rig: &mut Rig) -> HealStep {
    event(&mut rig.client, |e| match e {
        NodeResult::LinkHeal(heal) => match heal.step {
            HealStep::Failed {
                next_retry_in: Some(_),
                ..
            } => None,
            end => Some(end),
        },
        _ => None,
    })
    .await
}

pub(super) async fn heals(rig: &mut Rig) {
    assert_eq!(heal_ended(rig).await, HealStep::Reattached);
}

pub(super) async fn holding(gate: &Gate, what: &str) {
    tokio::time::timeout(PATIENCE, gate.holding())
        .await
        .unwrap_or_else(|_| panic!("never sent: {what}"));
}

/// A migrate the server answered, its answer held by the returned gate.
pub(super) async fn answered_migrate(rig: &Rig) -> GateProxy {
    let gate = GateProxy::start(rig.server_addr, NEVER, RESUME).await;
    migrate(rig, &gate).await;
    holding(&gate.down, "the migrate's answer").await;
    gate
}

/// The chains agree on `n`, a message crosses each way, and the session heals once more.
pub(super) async fn lives(mut rig: Rig, n: u64) {
    rig.until("both ends agree on the link", |rig| {
        chain(rig).0 == n && agree(rig)
    })
    .await;
    let server = event(&mut rig.server, |e| match e {
        NodeResult::ConnectSuccess(ok) => Some(ok.channel),
        _ => None,
    })
    .await;
    let client = rig.channel.take().expect("the rig keeps its channel");
    let (mut to_server, mut from_server) = client.split();
    let (mut to_client, mut from_client) = server.split();
    let crossed = async {
        to_server.send(&b"up"[..]).await.unwrap();
        to_client.send(&b"down"[..]).await.unwrap();
        (from_client.next().await, from_server.next().await)
    };
    let (up, down) = tokio::time::timeout(PATIENCE, crossed)
        .await
        .expect("a message did not arrive");
    assert_eq!(up.expect("the server's channel ended").as_ref(), b"up");
    assert_eq!(down.expect("the client's channel ended").as_ref(), b"down");
    rig.proxy.cut();
    heals(&mut rig).await;
    rig.until("both ends agree after the next heal", |rig| {
        chain(rig).0 > n && agree(rig)
    })
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_migrate_answered_after_the_heal_keeps_the_session() {
    let (mut rig, n) = settled().await;
    let gate = answered_migrate(&rig).await;
    rig.client_session().link.repath();
    heals(&mut rig).await;
    rig.until("the heal committed", |rig| chain(rig).0 == n + 1)
        .await;
    gate.down.open();
    assert!(migrated(&mut rig).await.is_err(), "the heal replaced it");
    lives(rig, n + 1).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_migrate_answered_before_the_heals_answer_keeps_the_session() {
    let (mut rig, n) = settles(Rig::started(Some((NEVER, RESUME))).await).await;
    let gate = answered_migrate(&rig).await;
    rig.client_session().link.repath();
    let healing = rig.gate.take().expect("a gated rig");
    holding(&healing.down, "the heal's answer").await;
    gate.down.open();
    assert!(migrated(&mut rig).await.is_err(), "the heal replaced it");
    healing.down.open();
    heals(&mut rig).await;
    rig.gate = Some(healing);
    lives(rig, n + 1).await;
}

/// The server answered the migrate and holds its next link; the client dropped it, and its heal
/// still answers the link before.
#[tokio::test(flavor = "multi_thread")]
async fn a_heal_reaching_the_server_after_the_migrate_was_dropped_keeps_the_session() {
    let (mut rig, n) = settles(Rig::started(Some((RESUME, NEVER))).await).await;
    let gate = answered_migrate(&rig).await;
    rig.client_session().link.repath();
    let healing = rig.gate.take().expect("a gated rig");
    holding(&healing.up, "the heal's resume").await;
    gate.down.open();
    assert!(migrated(&mut rig).await.is_err(), "the heal replaced it");
    assert_eq!(chain(&rig).0, n, "nothing is consumed yet");
    healing.up.open();
    heals(&mut rig).await;
    rig.gate = Some(healing);
    lives(rig, n + 1).await;
}

/// The client confirmed the migrate and the server committed it, but the client has not heard so
/// when its path is found dead: the heal answers the migrate's link.
#[tokio::test(flavor = "multi_thread")]
async fn a_heal_right_after_a_confirmed_migrate_keeps_the_session() {
    let (mut rig, n) = settled().await;
    let swap = HoldAt::Prefix(MAGIC_SWAP);
    let gate = GateProxy::start(rig.server_addr, NEVER, swap).await;
    migrate(&rig, &gate).await;
    holding(&gate.down, "the server's first frame on the new path").await;
    assert_eq!(chain(&rig).0, n + 1, "the server committed the migrate");
    assert_eq!(rig.client_link_index(), Some(n + 1));
    rig.client_session().link.repath();
    heals(&mut rig).await;
    lives(rig, n + 2).await;
}

/// A migrate asked for while a heal waits for its answer is declined, and the heal goes on.
///
/// Control: drop `redialling` from `migrate::answered`: the migrate goes out and replaces the heal.
#[tokio::test(flavor = "multi_thread")]
async fn a_migrate_asked_for_during_a_heal_leaves_it_alone() {
    let (mut rig, n) = settles(Rig::started(Some((NEVER, RESUME))).await).await;
    rig.client_session().link.repath();
    let healing = rig.gate.take().expect("a gated rig");
    holding(&healing.down, "the heal's answer").await;
    let gate = GateProxy::start(rig.server_addr, NEVER, NEVER).await;
    migrate(&rig, &gate).await;
    let declined = migrated(&mut rig).await.unwrap_err();
    assert!(declined.contains("healing"), "{declined}");
    healing.down.open();
    heals(&mut rig).await;
    rig.gate = Some(healing);
    lives(rig, n + 1).await;
}

/// A session whose server holds no resume key heals by v2. No answer is waited for after that, so
/// a migrate goes out (and this server, still without the key, is the one that refuses it).
///
/// Control: drop `reattached` from `heal_frame::reattach_once`: it is declined as still healing.
#[tokio::test(flavor = "multi_thread")]
async fn a_migrate_goes_out_after_a_v2_reattach() {
    let (mut rig, n) = settled().await;
    let token = rig.client.manager.resume_token(rig.cid).unwrap();
    let key = rig.key().into();
    let first = FirstUnknown::Theft;
    if let Some(holds) = inner_mut!(rig.server.manager).resume_holds.as_mut() {
        holds.issue(key, token, Challenge([0; 32]), 0, Millis(0), first);
        for n in 1..=n {
            let _ = holds.rotate(&key, &token, (0, Millis(0)), |_, c| *c);
            holds.acknowledged(&key, &token, n, (&GivenUp::default(), 0));
        }
    }
    rig.proxy.cut();
    heals(&mut rig).await;
    let gate = GateProxy::start(rig.server_addr, NEVER, NEVER).await;
    migrate(&rig, &gate).await;
    let refused = migrated(&mut rig).await.unwrap_err();
    assert!(refused.contains("SchemeMismatch"), "{refused}");
}
