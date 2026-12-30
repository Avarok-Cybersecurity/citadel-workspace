//! A member that changes what may be recorded of it while its tunnel runs (docs/plans/vpn/
//! 19-connection-records.md §19.4).

use super::mem::{framed, sink, source, unframe, v4, ASK};
use super::{open, read, Ended, Wishes};
use citadel_io::tokio::{self, sync::watch};
use citadel_vpn::{Ask, CloseReason, Frame, Grant, Packet, Records, RecordsChoice, Wish, VPN_MTU};
use futures::channel::mpsc::{UnboundedReceiver, UnboundedSender};
use futures::StreamExt;
use std::io;
use std::time::Duration;

const ME: [u8; 4] = [10, 77, 0, 2];
const SITE: [u8; 4] = [93, 184, 216, 34];
const KEPT: Records = Records::Connections { days: 7 };
/// Shorter than the half second between two asks.
const ONCE: Duration = Duration::from_millis(250);
const QUIET: Duration = Duration::from_millis(1_200);

fn grant(round: u64, records: Records) -> Grant {
    Grant {
        v4: Some((ME.into(), 16)),
        v6: None,
        resolvers: vec![],
        routes: vec![],
        mtu: VPN_MTU,
        round,
        records,
    }
}

fn wish(records: RecordsChoice, round: u64) -> Wish {
    Wish {
        ask: Ask {
            records,
            round,
            ..ASK
        },
        agreed: Some(7),
    }
}

struct Tunnel {
    device: UnboundedSender<io::Result<Packet>>,
    exit: UnboundedSender<io::Result<Packet>>,
    sent: UnboundedReceiver<Packet>,
    wishes: watch::Sender<Wish>,
    runs: tokio::task::JoinHandle<Ended>,
    _to_os: UnboundedReceiver<Packet>,
}

fn tunnel(wished: Wish, held: Grant) -> Tunnel {
    let (device, os_source) = source();
    let (os_sink, _to_os) = sink(usize::MAX);
    let (exit, from_exit) = source();
    let (to_exit, sent) = sink(1200);
    let (wishes, now) = watch::channel(wished);
    let runs = read((os_source, os_sink), (from_exit, to_exit), now.into(), held);
    Tunnel {
        device,
        exit,
        sent,
        wishes,
        runs: tokio::spawn(runs),
        _to_os,
    }
}

impl Tunnel {
    fn send(&self) {
        self.device.unbounded_send(Ok(v4(ME, SITE, 60))).unwrap();
    }

    fn hears(&self, frame: Frame) {
        self.exit.unbounded_send(framed(&frame)).unwrap();
    }

    /// Everything it sent for a while in which it asks at least twice while unanswered.
    async fn sent(&mut self) -> Vec<Frame> {
        tokio::time::sleep(QUIET).await;
        let mut all = Vec::new();
        while let Ok(packet) = self.sent.try_recv() {
            all.push(unframe(packet));
        }
        all
    }
}

fn is_packet(frame: &Frame) -> bool {
    matches!(frame, Frame::Packet(_))
}

/// Control: go on taking packets from the device while it waits.
#[tokio::test]
async fn off_sends_nothing_until_the_exit_confirms_it_and_the_tunnel_stays_up() {
    let mut run = tunnel(wish(RecordsChoice::On, 1), grant(1, KEPT));
    run.send();
    assert_eq!(run.sent().await.iter().filter(|f| is_packet(f)).count(), 1);

    let off = wish(RecordsChoice::Off, 2);
    let _ = run.wishes.send_replace(off);
    let asked = tokio::time::timeout(ONCE, run.sent.next()).await;
    assert_eq!(unframe(asked.unwrap().unwrap()), Frame::Ask(off.ask));
    run.send();
    run.hears(Frame::Grant(grant(1, KEPT)));
    let waiting = run.sent().await;
    assert!(!waiting.is_empty(), "asked again");
    assert!(waiting.iter().all(|frame| *frame == Frame::Ask(off.ask)));

    run.hears(Frame::Grant(grant(2, Records::Counts)));
    let sent = run.sent().await;
    assert_eq!(sent.iter().filter(|f| is_packet(f)).count(), 1);
    assert!(!run.runs.is_finished());
}

#[tokio::test]
async fn on_is_asked_for_at_once_and_holds_nothing_up() {
    let counts = grant(0, Records::Counts);
    let mut run = tunnel(wish(RecordsChoice::ServerSetting, 0), counts);
    let on = wish(RecordsChoice::On, 1);
    let _ = run.wishes.send_replace(on);
    run.send();
    let sent = run.sent().await;
    assert!(sent.contains(&Frame::Ask(on.ask)));
    assert!(sent.iter().any(is_packet));
}

/// Control: use every grant of the own round.
#[tokio::test]
async fn a_grant_that_keeps_more_ends_the_tunnel_with_the_reason_and_tells_the_exit() {
    let longer = Records::Connections { days: 8 };
    let set = wish(RecordsChoice::ServerSetting, 0);
    let mut run = tunnel(set, grant(0, KEPT));
    run.hears(Frame::Grant(grant(0, longer)));
    let ended = tokio::time::timeout(QUIET, run.runs).await;
    let ended = ended.expect("it ends").unwrap();
    assert!(matches!(ended, Ended::KeepsMore(says) if says == longer));
    let told = unframe(run.sent.next().await.unwrap());
    assert_eq!(told, Frame::Close(CloseReason::Stopped));

    let (exit, from_exit) = source();
    let (to_exit, _sent) = sink(1200);
    exit.unbounded_send(framed(&Frame::Grant(grant(0, longer))))
        .unwrap();
    let opened = open(&mut (from_exit, to_exit), Wishes::always(set)).await;
    assert!(matches!(opened, Err(Ended::KeepsMore(says)) if says == longer));
}

#[tokio::test(start_paused = true)]
async fn an_exit_that_never_confirms_ends_the_tunnel() {
    let run = tunnel(wish(RecordsChoice::On, 1), grant(1, KEPT));
    let _ = run.wishes.send_replace(wish(RecordsChoice::Off, 2));
    let ended = tokio::time::timeout(Duration::from_secs(90), run.runs).await;
    assert!(matches!(ended.unwrap().unwrap(), Ended::Silent));
}
