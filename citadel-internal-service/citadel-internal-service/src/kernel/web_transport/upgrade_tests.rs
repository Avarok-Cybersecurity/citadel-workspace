//! The upgrade loop (upgrade.rs) over the standby's in-memory server, a scripted edge and a
//! recording migrator, on tokio's paused clock: what it moves, when, and what the view says.
//!
//! The migrator is a test double: these tests are about the loop's decisions. The real Migrate,
//! over a real WebTransport edge, is tests/a_session_upgrades_onto_webtransport.rs and the SDK's
//! a_session_migrates_onto_webtransport.rs.

use super::policy::AGENT_UPGRADE_POLICY;
use super::seam::{ResumableLink, SessionMigrator};
use super::tests::{route, samples, session_with};
use super::{ProbeOutcome, WebTransportProber, WebTransportRoute};
use citadel_internal_service_types::WebTransportState;
use citadel_sdk::prelude::{MigrateFailure, MigratePath};
use futures::future::BoxFuture;
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::Duration;

/// An edge whose round trip and loss are whatever the test last set.
struct Edge(Mutex<ProbeOutcome>);

impl WebTransportProber for Edge {
    fn probe(&self, _: WebTransportRoute) -> BoxFuture<'static, ProbeOutcome> {
        let outcome = self.0.lock().clone();
        Box::pin(async move { outcome })
    }
}

/// Records each move's path and answers `answer`; the session's round trip is `rtt`.
struct Migrator {
    moves: Mutex<Vec<MigratePath>>,
    answer: Mutex<Result<(), MigrateFailure>>,
    rtt: Mutex<Duration>,
}

impl SessionMigrator for Migrator {
    fn migrate(
        &self,
        _: u64,
        link: Box<dyn ResumableLink>,
    ) -> BoxFuture<'static, Result<(), MigrateFailure>> {
        self.moves.lock().push(link.path());
        let answer = self.answer.lock().clone();
        Box::pin(async move { answer })
    }

    fn round_trip(&self, _: u64, _: Duration) -> BoxFuture<'static, Option<Duration>> {
        let rtt = *self.rtt.lock();
        Box::pin(async move { Some(rtt) })
    }
}

const CID: u64 = 7;

fn good() -> ProbeOutcome {
    Ok(samples(&[45.0], 20, 20))
}

struct Rig {
    standby: Arc<super::WebTransportStandby>,
    edge: Arc<Edge>,
    migrator: Arc<Migrator>,
}

fn upgrading(answer: Result<(), MigrateFailure>) -> Rig {
    let edge = Arc::new(Edge(Mutex::new(good())));
    let (standby, server) = session_with(Some(route()), edge.clone(), Some(AGENT_UPGRADE_POLICY));
    let migrator = Arc::new(Migrator {
        moves: Mutex::default(),
        answer: Mutex::new(answer),
        rtt: Mutex::new(Duration::from_millis(40)),
    });
    drop(tokio::spawn(standby.clone().run(
        CID,
        server,
        migrator.clone(),
    )));
    Rig {
        standby,
        edge,
        migrator,
    }
}

/// Lets `n` samples be taken.
async fn samples_taken(n: u32) {
    tokio::time::sleep(AGENT_UPGRADE_POLICY.sample_every * n - Duration::from_millis(1)).await;
}

fn moved_onto_webtransport(path: &MigratePath) -> bool {
    matches!(path, MigratePath::WebTransport(p) if p.endpoint.to_string().contains("turn1.wt.avarok.net"))
}

#[tokio::test(start_paused = true)]
async fn a_good_path_is_moved_onto_and_a_degraded_one_left_without_flapping() {
    let rig = upgrading(Ok(()));
    samples_taken(1).await;
    assert!(rig.migrator.moves.lock().is_empty(), "moved on one sample");
    samples_taken(1).await;
    let moves = rig.migrator.moves.lock().clone();
    assert!(
        moves.len() == 1 && moved_onto_webtransport(&moves[0]),
        "{moves:?}"
    );
    assert_eq!(
        rig.standby.view(CID).unwrap().state,
        WebTransportState::Active
    );

    // The session's round trip over WebTransport rises past the fallback bar.
    *rig.migrator.rtt.lock() = Duration::from_millis(150);
    samples_taken(2).await;
    assert_eq!(
        rig.migrator.moves.lock().len(),
        1,
        "left on two degraded samples"
    );
    samples_taken(1).await;
    assert!(matches!(
        rig.migrator.moves.lock().last(),
        Some(MigratePath::Home)
    ));
    assert_eq!(
        rig.standby.view(CID).unwrap().state,
        WebTransportState::Standby
    );

    // Good again at once: held home for the hold-down, then moved onto it once more.
    *rig.migrator.rtt.lock() = Duration::from_millis(40);
    let held =
        AGENT_UPGRADE_POLICY.hold_down.as_secs() / AGENT_UPGRADE_POLICY.sample_every.as_secs();
    samples_taken(held as u32 - 1).await;
    assert_eq!(
        rig.migrator.moves.lock().len(),
        2,
        "flapped inside the hold-down"
    );
    samples_taken(2).await;
    assert_eq!(rig.migrator.moves.lock().len(), 3);
}

#[tokio::test(start_paused = true)]
async fn a_lossy_edge_is_never_moved_onto() {
    let rig = upgrading(Ok(()));
    *rig.edge.0.lock() = Ok(samples(&[41.0], 100, 98));
    samples_taken(10).await;
    assert!(rig.migrator.moves.lock().is_empty());
    assert_eq!(
        rig.standby.view(CID).unwrap().state,
        WebTransportState::Standby
    );
}

#[tokio::test(start_paused = true)]
async fn a_server_that_predates_migrate_is_asked_once_and_never_again() {
    let rig = upgrading(Err(MigrateFailure::ServerPredatesMigrate));
    samples_taken(40).await;
    assert_eq!(rig.migrator.moves.lock().len(), 1);
    assert_eq!(
        rig.standby.view(CID).unwrap().state,
        WebTransportState::Standby
    );
}

#[tokio::test(start_paused = true)]
async fn a_failed_move_waits_out_the_hold_down() {
    let rig = upgrading(Err(MigrateFailure::Failed("refused".into())));
    samples_taken(2).await;
    assert_eq!(rig.migrator.moves.lock().len(), 1);
    samples_taken(10).await;
    assert_eq!(
        rig.migrator.moves.lock().len(),
        1,
        "retried inside the hold-down"
    );
    assert_eq!(
        rig.standby.view(CID).unwrap().state,
        WebTransportState::Standby
    );
}

#[tokio::test(start_paused = true)]
async fn a_heal_brings_the_session_home_and_holds_it_there() {
    let rig = upgrading(Ok(()));
    samples_taken(2).await;
    assert_eq!(
        rig.standby.view(CID).unwrap().state,
        WebTransportState::Active
    );
    rig.standby.healed(CID);
    assert_eq!(
        rig.standby.view(CID).unwrap().state,
        WebTransportState::Standby
    );
    samples_taken(10).await;
    assert_eq!(
        rig.migrator.moves.lock().len(),
        1,
        "moved again inside the hold-down"
    );
}
