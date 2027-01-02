//! The exit's setting for records changes while members are connected (docs/plans/vpn/
//! 19-connection-records.md §19.4): only those who follow it are touched, and nobody is recorded
//! under the new one before they heard it.

use super::exec_connections_rig::{exit, records, Exit, KEPT, QUIET};
use super::mem_disk::Disk;
use citadel_io::tokio;
use citadel_vpn::{CloseReason, Frame, Records, RecordsChoice};
use futures::StreamExt;
use RecordsChoice::{Off, On, ServerSetting};

async fn hears_nothing(member: &mut super::exec_connections_rig::Member) {
    let heard = tokio::time::timeout(QUIET, member.hears.next()).await;
    assert!(heard.is_err(), "its choice comes first: {heard:?}");
}

async fn recorded_by(exit: Exit, disk: &Disk, n: usize) -> Vec<String> {
    drop(exit.from_internet);
    let _ended = exit.runs.await.unwrap();
    let who = |line: &String| line.split('\t').nth(2).unwrap().to_string();
    let mut all: Vec<_> = records(disk, n).await.iter().map(who).collect();
    all.sort_unstable();
    all
}

/// Control: leave the change out of `exec`, and the follower hears nothing.
#[tokio::test]
async fn turned_on_a_follower_is_closed_and_recorded_only_once_it_asked_again() {
    let disk = Disk::default();
    let mut exit = exit(false, &disk, 1_000_000);
    let (mut follows, mut never) = (exit.member(7), exit.member(8));
    let _ = follows.granted(ServerSetting, 0).await;
    let _ = never.granted(Off, 0).await;
    assert!(exit.passes(&follows, 443, 100).await);
    exit.setting.unbounded_send(true).unwrap();
    let closed = Frame::Close(CloseReason::RecordsChanged);
    assert_eq!(follows.hear().await, closed);
    hears_nothing(&mut never).await;
    assert!(!exit.passes(&follows, 443, 100).await, "it has no tunnel");
    assert!(exit.passes(&never, 443, 100).await);
    assert_eq!(follows.granted(ServerSetting, 0).await.records, KEPT);
    assert!(exit.passes(&follows, 443, 100).await);
    assert_eq!(recorded_by(exit, &disk, 1).await, ["7"]);
}

/// Control: leave its open connections open, and what it sends after is in the record.
#[tokio::test]
async fn turned_off_a_follower_goes_on_unrecorded_under_a_new_grant() {
    let disk = Disk::default();
    let mut exit = exit(true, &disk, 1_000_000);
    let (mut follows, mut always) = (exit.member(7), exit.member(8));
    let held = follows.granted(ServerSetting, 3).await;
    let _ = always.granted(On, 0).await;
    assert!(exit.passes(&follows, 443, 100).await);
    exit.setting.unbounded_send(false).unwrap();
    let Frame::Grant(now) = follows.hear().await else {
        panic!("no new grant");
    };
    assert!(now.same_network(&held) && now.round == 3);
    assert_eq!(now.records, Records::Counts);
    hears_nothing(&mut always).await;
    assert_eq!(records(&disk, 1).await.len(), 1, "written while it runs on");
    for member in [&follows, &always] {
        assert!(exit.passes(member, 80, 900).await);
    }
    let bytes = |line: &String| line.split('\t').nth(6).unwrap().to_string();
    drop(exit.from_internet);
    let _ended = exit.runs.await.unwrap();
    let mut sent: Vec<_> = records(&disk, 2).await.iter().map(bytes).collect();
    sent.sort_unstable();
    assert_eq!(
        sent,
        ["100", "900"],
        "the follower's first, and the other's"
    );
}
