//! The chain's freeze during a Migrate, end to end over the in-crate rig (SWAP.md §2, "The
//! freeze"). Each race is run in one order every time: a gate on the new path holds the frame
//! that decides it while the test lands a rekey, and the test waits on the chain's state, not on
//! time.
//!
//! - A rekey between the server admitting a Migrate and its confirmation: held, so the Migrate
//!   commits, and the chain moves right after. The client then heals over the link it holds.
//! - A rotation that reaches the client after it read the link its Migrate answers (a migrate
//!   right after login, whose rekey is still landing): kept, not acknowledged, so the server still
//!   holds that link and the Migrate is no theft.
//! - A Migrate that fails after admission: the rekey it held moves the chain at once.
//!
//! Controls: no freeze in `ResumeHolds::rotate` → the first never settles; no deferral in
//! `rotation::client_received` → the second is refused as theft; no `rotate_held` on abandon →
//! the third's chain never moves.

use super::frame::MAGIC_V3;
use super::rig::{event, Rig};
use super::rig_gate::{GateProxy, HoldAt};
use crate::prelude::*;

pub(super) fn chain(rig: &Rig) -> (u64, Option<u64>, bool) {
    let key = rig.key().into();
    let holds = &inner!(rig.server.manager).resume_holds;
    holds
        .as_ref()
        .and_then(|holds| holds.chain(&key))
        .expect("the server holds no chain")
}

pub(super) fn deferred(rig: &Rig) -> bool {
    let session = rig.client_session();
    let resume = session.link.resume();
    resume
        .as_ref()
        .is_some_and(|client| client.deferred.is_some())
}

pub(super) fn agree(rig: &Rig) -> bool {
    let (n, previous, held) = chain(rig);
    previous.is_none() && !held && rig.client_link_index() == Some(n)
}

pub(super) async fn rekey(rig: &Rig) -> Ticket {
    let v_conn_type = VirtualTargetType::LocalGroupServer {
        session_cid: rig.cid,
    };
    let rekey = NodeRequest::ReKey(ReKey { v_conn_type });
    rig.client.remote.send(rekey).await.unwrap()
}

/// The client's rekey `asked` for is over. The chain settles before that, and until then the
/// client refuses another as already in progress.
async fn concluded(rig: &mut Rig, asked: Ticket) {
    let status = event(&mut rig.client, |e| match e {
        NodeResult::ReKeyResult(result) if result.ticket == asked => Some(result.status),
        _ => None,
    })
    .await;
    assert!(
        matches!(status, ReKeyReturnType::Success { .. }),
        "{status:?}"
    );
}

/// A rig whose chain has rotated once and settled: no rekey is still landing at either end.
pub(super) async fn settled() -> (Rig, u64) {
    settles(Rig::start().await).await
}

/// [`settled`], for a rig already started.
pub(super) async fn settles(mut rig: Rig) -> (Rig, u64) {
    let key = rig.key();
    rig.until("the server registered the resume key", |rig| {
        rig.server.manager.resumes_only_by_v3(&key)
    })
    .await;
    rig.until("the login's chain settled", agree).await;
    let (n, ..) = chain(&rig);
    let asked = rekey(&rig).await;
    concluded(&mut rig, asked).await;
    rig.until("a rekey moved the chain and both ends agree", |rig| {
        chain(rig).0 > n && agree(rig)
    })
    .await;
    let n = chain(&rig).0;
    (rig, n)
}

pub(super) async fn migrate(rig: &Rig, gate: &GateProxy) {
    let to = MigratePath::To {
        addr: gate.addr,
        endpoint: None,
    };
    let request = NodeRequest::MigrateSession(MigrateSession {
        session_cid: rig.cid,
        to,
    });
    let _ = rig.client.remote.send(request).await.unwrap();
}

pub(super) async fn migrated(rig: &mut Rig) -> Result<(), String> {
    let cid = rig.cid;
    event(&mut rig.client, |e| match e {
        NodeResult::Migrate(result) if result.session_cid == cid => {
            Some(result.outcome.map_err(|failure| failure.to_string()))
        }
        _ => None,
    })
    .await
}

/// The path is cut; the client heals over the link it holds, which the server must hold too.
pub(super) async fn heals(rig: &mut Rig, gate: &GateProxy) {
    gate.cut();
    let cid = rig.cid;
    let end = event(&mut rig.client, |e| match e {
        NodeResult::LinkHeal(heal) if heal.session_cid == cid => match heal.step {
            HealStep::Failed {
                next_retry_in: Some(_),
                ..
            } => None,
            step => Some(step),
        },
        _ => None,
    })
    .await;
    assert_eq!(end, HealStep::Reattached, "the chains diverged");
}

#[citadel_io::tokio::test(flavor = "multi_thread")]
async fn a_rekey_between_admission_and_confirmation_keeps_the_migrate() {
    let (mut rig, n) = settled().await;
    let gate = GateProxy::start(rig.server_addr, HoldAt::Nothing, HoldAt::Prefix(MAGIC_V3)).await;
    migrate(&rig, &gate).await;
    gate.down.holding().await;
    rekey(&rig).await;
    rig.until("the rekey landed on the server", |rig| {
        let (current, _, held) = chain(rig);
        held || current > n
    })
    .await;
    gate.down.open();
    assert_eq!(migrated(&mut rig).await, Ok(()));
    rig.until(
        "the held rekey moved the chain and both ends agree",
        |rig| chain(rig).0 == n + 2 && agree(rig),
    )
    .await;
    heals(&mut rig, &gate).await;
}

#[citadel_io::tokio::test(flavor = "multi_thread")]
async fn a_rotation_reaching_a_migrating_client_is_not_theft() {
    let (mut rig, n) = settled().await;
    let gate = GateProxy::start(rig.server_addr, HoldAt::Index(0), HoldAt::Nothing).await;
    migrate(&rig, &gate).await;
    gate.up.holding().await;
    rekey(&rig).await;
    rig.until("the rotation reached the client", |rig| {
        let (current, previous, _) = chain(rig);
        current == n + 1 && (deferred(rig) || previous.is_none())
    })
    .await;
    gate.up.open();
    assert_eq!(migrated(&mut rig).await, Ok(()));
    assert!(rig.server_holds(), "the server ended the session");
    rig.until("both ends agree on the committed link", agree)
        .await;
    heals(&mut rig, &gate).await;
}

#[citadel_io::tokio::test(flavor = "multi_thread")]
async fn a_failed_migrate_lets_its_held_rekey_move_the_chain() {
    let (mut rig, n) = settled().await;
    let gate = GateProxy::start(rig.server_addr, HoldAt::Nothing, HoldAt::Prefix(MAGIC_V3)).await;
    migrate(&rig, &gate).await;
    gate.down.holding().await;
    rekey(&rig).await;
    rig.until("the server held the rekey", |rig| chain(rig).2)
        .await;
    gate.cut();
    assert!(
        migrated(&mut rig).await.is_err(),
        "a migrate over a cut path succeeded"
    );
    rig.until(
        "the held rekey moved the chain and both ends agree",
        |rig| chain(rig).0 == n + 1 && agree(rig),
    )
    .await;
}
