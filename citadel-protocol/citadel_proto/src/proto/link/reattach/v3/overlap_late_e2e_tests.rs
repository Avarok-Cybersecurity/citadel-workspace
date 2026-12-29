//! A migrate and a heal of one session at the same time (`overlap_e2e_tests`), where one of them
//! acts late: a rotation kept for a migrate, a dial that outlasts a heal, a resume that arrives
//! after one, and a confirmation whose write is reported failed though it arrived.
//!
//! The last is a KNOWN OPEN ORDER: the heal that follows is a new proof over a link the server
//! consumed, which nothing the client names tells from a second holder of the session's keys, so
//! the server ends the session. `should_panic` says so, and fails once the order is closed.

use super::frame::MAGIC_V3;
use super::late_resume_e2e_tests::{holds, refusals, ENDED};
use super::migrate::client_migrates;
use super::migrate_freeze_e2e_tests::{
    agree, chain, deferred, migrate, migrated, rekey, settled, settles,
};
use super::overlap_e2e_tests::{heal_ended, heals, holding, lives};
use super::rig::{Rig, PATIENCE};
use super::rig_gate::{GateProxy, HoldAt};
use super::swap_frame::MAGIC_SWAP;
use crate::proto::link::path_dialer::{Dialing, PathDialer};
use crate::proto::misc::native_io::NativeIO;
use crate::proto::misc::net::GenericNetworkStream;
use citadel_io::tokio;
use citadel_io::tokio::io::AsyncReadExt;
use citadel_io::tokio::net::{TcpListener, TcpStream};
use citadel_io::tokio::sync::Semaphore;
use std::net::SocketAddr;
use std::sync::Arc;

const NEVER: HoldAt = HoldAt::Nothing;
const RESUME: HoldAt = HoldAt::Prefix(MAGIC_V3);

/// A rotation reached the client while its migrate was in flight, and the migrate ended while a
/// heal waited for its answer: the rotation's link stays kept, and the heal moves past it.
///
/// Control: apply it whatever is waited for (`ClientResume::take_deferred`): the ends part.
#[tokio::test(flavor = "multi_thread")]
async fn a_rotation_kept_for_a_migrate_that_ended_during_a_heal_keeps_the_session() {
    let (mut rig, n) = settles(Rig::started(Some((NEVER, RESUME))).await).await;
    let gate = GateProxy::start(rig.server_addr, HoldAt::Index(0), NEVER).await;
    migrate(&rig, &gate).await;
    holding(&gate.up, "the migrate's resume").await;
    rekey(&rig).await;
    rig.until("the rotation was kept", deferred).await;
    rig.client_session().link.repath();
    let healing = rig.gate.take().expect("a gated rig");
    holding(&healing.down, "the heal's answer").await;
    gate.cut();
    assert!(migrated(&mut rig).await.is_err(), "its path was cut");
    assert_eq!(rig.client_link_index(), Some(n), "the heal is waited for");
    healing.down.open();
    heals(&mut rig).await;
    rig.until("both ends agree after the heal", agree).await;
    rig.gate = Some(healing);
    let n = chain(&rig).0;
    lives(rig, n).await;
}

/// Dials once it is let to.
struct HeldDial {
    addr: SocketAddr,
    dialled: Arc<Semaphore>,
    go: Arc<Semaphore>,
}

impl PathDialer<NativeIO> for HeldDial {
    fn describe(&self) -> String {
        "a held dial".into()
    }

    fn dial(&self) -> Dialing<NativeIO> {
        let (addr, dialled, go) = (self.addr, self.dialled.clone(), self.go.clone());
        Box::pin(async move {
            dialled.add_permits(1);
            let _go = go.acquire_owned().await.unwrap();
            let stream = TcpStream::connect(addr).await?;
            Ok(GenericNetworkStream::OrderedReliable(stream))
        })
    }
}

/// A migrate whose dial outlasted a heal is not sent.
///
/// Control: drop the check after `dial` in `migrate::answered`: its resume arrives.
#[tokio::test(flavor = "multi_thread")]
async fn a_migrate_superseded_while_it_dialled_is_not_sent() {
    let (mut rig, n) = settled().await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let dialer = HeldDial {
        addr: listener.local_addr().unwrap(),
        dialled: Arc::new(Semaphore::new(0)),
        go: Arc::new(Semaphore::new(0)),
    };
    let (dialled, go) = (dialer.dialled.clone(), dialer.go.clone());
    let session = rig.client_session();
    let migrating = tokio::spawn(async move { client_migrates(&session, &dialer).await });
    let _dialled = dialled.acquire().await.unwrap();
    rig.client_session().link.repath();
    heals(&mut rig).await;
    go.add_permits(1);
    let (mut path, _) = listener.accept().await.unwrap();
    let mut first = [0u8; 1];
    let read = tokio::time::timeout(PATIENCE, path.read(&mut first))
        .await
        .expect("the path was not closed");
    assert_eq!(read.unwrap(), 0, "the superseded resume was sent");
    assert!(migrating.await.unwrap().is_err(), "the heal replaced it");
    lives(rig, n + 1).await;
}

/// The migrate's resume was on its way when the heal committed. The heal's resume named it, so
/// the server refuses it as one its client gave up on.
#[tokio::test(flavor = "multi_thread")]
async fn a_migrates_resume_arriving_after_the_heal_keeps_the_session() {
    let (mut rig, n) = settled().await;
    let gate = GateProxy::start(rig.server_addr, RESUME, NEVER).await;
    migrate(&rig, &gate).await;
    holding(&gate.up, "the migrate's resume").await;
    rig.client_session().link.repath();
    heals(&mut rig).await;
    rig.until("the heal committed", |rig| chain(rig).0 == n + 1)
        .await;
    let before = refusals(&rig);
    gate.up.open();
    rig.until("the server answered the migrate's resume", |rig| {
        refusals(rig) != before
    })
    .await;
    assert!(holds(&rig), "{ENDED}");
    assert!(migrated(&mut rig).await.is_err(), "the heal replaced it");
    lives(rig, n + 1).await;
}

/// KNOWN OPEN ORDER: the migrate's confirmation arrived, and the server committed, but the client
/// was told its write failed, so it stays on the link it held. No socket fails that way on demand:
/// the test puts the client back on that link, as `swap_cut::client_moves` leaves it.
#[tokio::test(flavor = "multi_thread")]
#[should_panic(expected = "the server ended the session")]
async fn a_confirmation_that_arrived_though_its_write_failed_keeps_the_session() {
    let (mut rig, n) = settled().await;
    let session = rig.client_session();
    let held = session
        .link
        .resume()
        .as_ref()
        .map(|held| (held.n, held.link));
    let swap = HoldAt::Prefix(MAGIC_SWAP);
    let gate = GateProxy::start(rig.server_addr, NEVER, swap).await;
    migrate(&rig, &gate).await;
    holding(&gate.down, "the server's first frame on the new path").await;
    assert_eq!(chain(&rig).0, n + 1, "the server committed the migrate");
    rig.until("the client moved", |rig| {
        rig.client_link_index() == Some(n + 1)
    })
    .await;
    if let (Some(client), Some((n, link))) = (session.link.resume().as_mut(), held) {
        client.rotated(n, link, 0);
    }
    session.link.repath();
    let end = heal_ended(&mut rig).await;
    assert!(rig.server_holds(), "{ENDED}");
    assert_eq!(end, crate::prelude::HealStep::Reattached);
    let n = chain(&rig).0;
    lives(rig, n).await;
}
