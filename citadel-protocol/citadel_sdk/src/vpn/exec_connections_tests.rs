//! Connection records through a running exit (docs/plans/vpn/19-connection-records.md): exactly
//! those are recorded whose grant says so, no packet waits for the disk, and only those whose
//! connections cannot be written lose their tunnel.

use super::exec_connections_rig::{exit, records, tcp, DAY, KEPT, NOON, QUIET, SITE, SOON};
use super::mem::{sink, source, v4, ASK};
use super::mem_disk::Disk;
use super::{open, read, Ended};
use citadel_io::tokio::{self, sync::watch};
use citadel_vpn::{Ask, CloseReason, Frame, Records, RecordsChoice, RefuseReason, Wish};
use futures::StreamExt;
use std::time::Duration;
use RecordsChoice::{Off, On, ServerSetting};

/// Control: record by the exit's setting, or before the table let the packet pass.
#[tokio::test]
async fn exactly_those_are_recorded_whose_grant_says_so() {
    for on in [true, false] {
        let disk = Disk::default();
        let mut exit = exit(on, &disk, 1_000_000);
        for (cid, choice, says) in [
            (1, ServerSetting, if on { KEPT } else { Records::Counts }),
            (2, On, KEPT),
            (3, Off, Records::Counts),
        ] {
            let mut member = exit.member(cid);
            assert_eq!(member.granted(choice, 0).await.records, says);
            assert!(exit.passes(&member, 443, 100).await);
            let back = tcp(member.me, 443, false, 900);
            exit.from_internet.unbounded_send(Ok(back)).unwrap();
            assert!(matches!(member.hear().await, Frame::Packet(_)));
            let spoofed = v4([10, 77, 0, 99], SITE, 600).0.freeze();
            member.say(Frame::Packet(spoofed));
        }
        drop(exit.from_internet);
        assert!(matches!(exit.runs.await.unwrap(), Ended::ServeEnded));
        let line = |cid| {
            let at = "2024-10-04T12:00:00Z";
            format!("{at}\t{at}\t{cid}\ttcp\t93.184.216.34\t443\t100\t900")
        };
        let recorded = if on {
            vec![line(1), line(2)]
        } else {
            vec![line(2)]
        };
        let mut written = records(&disk, recorded.len()).await;
        written.sort_unstable();
        assert_eq!(written, recorded, "written as the exit stopped");
        assert_eq!(disk.lines(DAY)[0].split(' ').next_back(), Some("9"));
    }
}

/// Control: leave the connections open at the `ask`, or take the late `ask` as the newest.
#[tokio::test]
async fn off_ends_the_records_at_that_ask_and_a_late_ask_brings_none_back() {
    let disk = Disk::default();
    let mut exit = exit(false, &disk, 1_000_000);
    let mut member = exit.member(7);
    let recorded = member.granted(On, 1).await;
    assert!(exit.passes(&member, 443, 100).await);
    let off = member.granted(Off, 2).await;
    assert!(off.same_network(&recorded), "the tunnel is the same");
    assert_eq!(records(&disk, 1).await.len(), 1, "written while it runs on");
    assert_eq!(member.granted(On, 1).await, off, "the grant held");
    assert!(exit.passes(&member, 443, 100).await);
    assert!(exit.passes(&member, 80, 100).await);
    drop(exit.from_internet);
    let _ended = exit.runs.await.unwrap();
    assert_eq!(records(&disk, 1).await.len(), 1);
}

/// Control: end everybody's tunnel, or nobody's, on a failed write.
#[tokio::test]
async fn a_failed_write_ends_the_recorded_alone_until_the_disk_takes_writes_again() {
    let disk = Disk::default();
    let mut exit = exit(true, &disk, 1_000_000);
    let (mut recorded, mut counted) = (exit.member(7), exit.member(8));
    let _ = recorded.granted(ServerSetting, 0).await;
    let _ = counted.granted(Off, 0).await;
    assert!(exit.passes(&recorded, 443, 100).await);
    disk.breaks(true);
    exit.clock.set(NOON + 600);
    let closed = recorded.hear().await;
    assert_eq!(closed, Frame::Close(CloseReason::CannotRecord));
    assert!(!exit.passes(&recorded, 443, 100).await);
    let refused = Frame::Refuse(RefuseReason::CannotRecord);
    assert_eq!(recorded.ask(ServerSetting, 0).await, refused);
    assert!(exit.passes(&counted, 443, 100).await);
    assert_eq!(counted.granted(Off, 0).await.records, Records::Counts);

    disk.breaks(false);
    let again = async {
        while recorded.ask(ServerSetting, 0).await == refused {
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    };
    tokio::time::timeout(SOON, again)
        .await
        .expect("its asks have the disk tried again");
    assert_eq!(
        records(&disk, 1).await.len(),
        1,
        "what waited is written, once"
    );
    assert!(exit.passes(&recorded, 443, 100).await);
}

/// Control: write where the packets are carried.
#[tokio::test]
async fn a_disk_that_does_not_answer_holds_up_no_packet() {
    let disk = Disk::default();
    let mut exit = exit(true, &disk, 1_000_000);
    let mut member = exit.member(7);
    let _ = member.granted(ServerSetting, 0).await;
    assert!(disk.days().is_empty(), "no file for nothing to record");
    disk.hangs(true);
    for minute in 0..5 {
        exit.clock.set(NOON + minute * 600);
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert!(exit.passes(&member, 443, 100).await);
    }
    assert_eq!(disk.writes(), 0);
    disk.hangs(false);
    assert_eq!(records(&disk, 4).await.len(), 4);
}

/// A member that opens connection after connection. Control: refuse at the size alone, and the
/// other member's tunnel ends with it.
#[tokio::test]
async fn a_member_that_fills_its_share_ends_its_own_tunnel_alone() {
    let disk = Disk::default();
    let mut exit = exit(true, &disk, 200_000);
    let (mut greedy, mut other) = (exit.member(7), exit.member(8));
    let _ = greedy.granted(ServerSetting, 0).await;
    let _ = other.granted(ServerSetting, 0).await;
    let mut closed = None;
    for port in 1..20_000 {
        exit.clock.set(NOON + u64::from(port));
        if !exit.passes(&greedy, port, 60).await {
            closed = Some(greedy.hear().await);
            break;
        }
    }
    assert_eq!(closed, Some(Frame::Close(CloseReason::CannotRecord)));
    let refused = Frame::Refuse(RefuseReason::CannotRecord);
    assert_eq!(greedy.ask(On, 1).await, refused);
    assert!(exit.passes(&other, 443, 100).await, "goes on");
    assert_eq!(other.granted(ServerSetting, 0).await.records, KEPT);
    assert_eq!(greedy.granted(Off, 2).await.records, Records::Counts);
}

/// Control: forget how many connections a member opened as its records end.
#[tokio::test]
async fn a_member_that_flaps_its_choice_writes_no_more_records_than_one_that_does_not() {
    let disk = Disk::default();
    let mut exit = exit(false, &disk, 1_000_000);
    let mut member = exit.member(7);
    let mut passed = 0;
    for round in 0..15 {
        let _ = member.granted(On, 2 * round).await;
        for port in [1, 2] {
            passed += usize::from(exit.passes(&member, port, 60).await);
        }
        let _ = member.granted(Off, 2 * round + 1).await;
    }
    assert_eq!(passed, 10, "as many as may be opened in a second");
    tokio::time::sleep(QUIET).await;
    assert_eq!(records(&disk, 10).await.len(), 10);
}

/// A member's own `open` and `read`, its choice changed while they run. Control: use the wish the
/// tunnel was opened with for every `ask`.
#[tokio::test]
async fn a_members_own_tunnel_is_recorded_from_on_to_off_and_stays_up() {
    let disk = Disk::default();
    let mut exit = exit(false, &disk, 1_000_000);
    let member = exit.member(7);
    let (to_exit, sent) = sink(1200);
    let _pipe = tokio::spawn(sent.map(|packet| Ok(Ok(packet))).forward(member.says));
    let wish = |records, round| Wish {
        ask: Ask {
            records,
            round,
            ..ASK
        },
        agreed: Some(9),
    };
    let (wishes, now) = watch::channel(wish(ServerSetting, 0));
    let mut citadel = (member.hears.map(Ok), to_exit);
    let grant = open(&mut citadel, now.clone().into()).await.unwrap();
    let me = grant.v4.unwrap().0.octets();
    let (device, from_os) = source();
    let (to_os, _os) = sink(usize::MAX);
    let run = tokio::spawn(read((from_os, to_os), citadel, now.into(), grant));
    for (round, choice, port) in [(0, ServerSetting, 1), (1, On, 2), (2, Off, 3)] {
        let _ = wishes.send_replace(wish(choice, round));
        tokio::time::sleep(QUIET).await;
        let packet = tcp(me, port, true, 60);
        device.unbounded_send(Ok(packet.clone())).unwrap();
        let out = tokio::time::timeout(SOON, exit.to_internet.next()).await;
        assert_eq!(out.unwrap().unwrap(), packet);
    }
    assert!(!run.is_finished());
    drop(device);
    assert!(matches!(run.await.unwrap(), Ended::OsEnded));
    let recorded = records(&disk, 1).await;
    assert_eq!(recorded.len(), 1);
    assert!(recorded[0].contains("\t2\t60\t0"), "{recorded:?}");
}
