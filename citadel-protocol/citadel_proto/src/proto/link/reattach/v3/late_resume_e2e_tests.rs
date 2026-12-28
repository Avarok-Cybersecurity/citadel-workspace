//! A resume its client gave up on that reaches the server after a later one committed, end to end
//! over the in-crate rig. A gate holds the first resume on its way, as a path that broke at the
//! client's end goes on delivering what it was given, and lets it through once the next attempt
//! stands. The session lives, carries messages both ways, and heals again.

use super::admission::{FirstUnknown, ResumeTally};
use super::frame::MAGIC_V3;
use super::migrate_freeze_e2e_tests::{agree, chain, migrate, migrated, rekey, settled, settles};
use super::overlap_e2e_tests::{heals, holding, lives};
use super::rig::Rig;
use super::rig_gate::{GateProxy, HoldAt};
use crate::constants::GIVEN_UP_SINCE;
use citadel_io::tokio;
use embedded_semver::Semver;

pub(super) const ENDED: &str = "the server ended the session";

/// How many resumes of the rig's session the server refused; `None` once it holds none.
pub(super) fn refusals(rig: &Rig) -> Option<u64> {
    let key = rig.key().into();
    let holds = &inner!(rig.server.manager).resume_holds;
    holds.as_ref().and_then(|holds| holds.refusals(&key))
}

/// Whether the server still holds the rig's session and its chain. A resume it takes for a second
/// holder's ends both, the chain first.
pub(super) fn holds(rig: &Rig) -> bool {
    refusals(rig).is_some() && rig.server_holds()
}

/// A settled rig whose path was cut, its first resume held on the way to the server.
pub(super) async fn first_resume_held() -> (Rig, u64, GateProxy) {
    let gated = Some((HoldAt::Once(MAGIC_V3), HoldAt::Nothing));
    let (mut rig, n) = settles(Rig::started(gated).await).await;
    rig.proxy.cut();
    let gate = rig.gate.take().expect("a gated rig");
    holding(&gate.up, "the first resume").await;
    (rig, n, gate)
}

/// The next attempt committed; then the held resume arrives and the server answers it.
pub(super) async fn arrives_late(rig: &mut Rig, n: u64, gate: &GateProxy) {
    heals(rig).await;
    rig.until("the later attempt committed", |rig| {
        chain(rig).0 == n + 1 && agree(rig)
    })
    .await;
    let before = refusals(rig);
    gate.up.open();
    rig.until("the server answered the late resume", |rig| {
        refusals(rig) != before
    })
    .await;
}

/// The client's end of the path breaks at once, while what fronts the server still forwards what
/// it was given. No deadline is waited for.
#[tokio::test(flavor = "multi_thread")]
async fn a_resume_forwarded_after_its_client_moved_on_keeps_the_session() {
    let (mut rig, n, gate) = first_resume_held().await;
    rig.proxy.cut();
    arrives_late(&mut rig, n, &gate).await;
    assert!(holds(&rig), "{ENDED}");
    lives(rig, n + 1).await;
}

/// The client waits out the answer of the held resume, then heals by the next one.
#[tokio::test(flavor = "multi_thread")]
async fn a_resume_that_arrives_after_its_answer_was_due_keeps_the_session() {
    let (mut rig, n, gate) = first_resume_held().await;
    arrives_late(&mut rig, n, &gate).await;
    assert!(holds(&rig), "{ENDED}");
    lives(rig, n + 1).await;
}

fn tally(rig: &Rig) -> ResumeTally {
    let holds = &inner!(rig.server.manager).resume_holds;
    holds.as_ref().expect("a managed server").tally()
}

/// The client takes its server for the release before the one that reads what a resume names.
fn takes_its_server_for_the_release_before(rig: &Rig) {
    let (major, minor, patch) = GIVEN_UP_SINCE;
    let before = Semver::new(major as _, minor as _, patch as usize - 1);
    let session = rig.client_session();
    inner_mut_state!(session.state_container).adjacent_protocol_version = before.to_u32().ok();
}

/// A migrate that was never answered leaves its session on the path it had, and a rekey there
/// retires the link the migrate's resume was made over. The link's acknowledgement names that
/// resume, so it is known when it arrives.
#[tokio::test(flavor = "multi_thread")]
async fn a_given_up_migrates_resume_arriving_after_a_rekey_retired_its_link_keeps_the_session() {
    let (mut rig, n) = settled().await;
    let gate = GateProxy::start(rig.server_addr, HoldAt::Prefix(MAGIC_V3), HoldAt::Nothing).await;
    migrate(&rig, &gate).await;
    holding(&gate.up, "the migrate's resume").await;
    assert!(migrated(&mut rig).await.is_err(), "it was never answered");
    rekey(&rig).await;
    rig.until("the rekey's link was acknowledged", |rig| {
        chain(rig).0 == n + 1 && agree(rig)
    })
    .await;
    let before = refusals(&rig);
    gate.up.open();
    rig.until("the server answered the late resume", |rig| {
        refusals(rig) != before
    })
    .await;
    assert!(holds(&rig), "{ENDED}");
    assert_eq!(tally(&rig).excused, 1);
    lives(rig, n + 1).await;
}

/// The two tests above count as refused because named, and nothing else.
#[tokio::test(flavor = "multi_thread")]
async fn a_late_resume_is_counted_as_one_its_client_named() {
    let (mut rig, n, gate) = first_resume_held().await;
    rig.proxy.cut();
    arrives_late(&mut rig, n, &gate).await;
    let counted = ResumeTally {
        excused: 1,
        ..ResumeTally::default()
    };
    assert_eq!(tally(&rig), counted);
}

/// A client from before the release names nothing, and its server knows it signed in as one.
/// Its one late resume is refused and counted, and the session lives.
#[tokio::test(flavor = "multi_thread")]
async fn a_late_resume_of_a_client_from_before_the_release_keeps_the_session_once() {
    let (mut rig, n, gate) = first_resume_held().await;
    takes_its_server_for_the_release_before(&rig);
    if let Some(holds) = inner_mut!(rig.server.manager).resume_holds.as_mut() {
        holds.signed_in_as(&rig.key().into(), FirstUnknown::Warning);
    }
    rig.proxy.cut();
    arrives_late(&mut rig, n, &gate).await;
    assert!(holds(&rig), "{ENDED}");
    let counted = ResumeTally {
        warned: 1,
        ..ResumeTally::default()
    };
    assert_eq!(tally(&rig), counted, "nothing was named");
    lives(rig, n + 1).await;
}

/// To a server from before the release a client names nothing: that server would read a resume
/// that names some as one whose proof does not open. Here the server is this release's and takes
/// the client for this release's too, so what it does with the late resume shows what it was
/// sent: nothing named, and the session ends as it does between two older ends.
#[tokio::test(flavor = "multi_thread")]
async fn a_client_names_nothing_to_a_server_from_before_the_release() {
    let (mut rig, n, gate) = first_resume_held().await;
    takes_its_server_for_the_release_before(&rig);
    rig.proxy.cut();
    arrives_late(&mut rig, n, &gate).await;
    assert!(!holds(&rig), "the late resume was known");
}
