use super::*;
use crate::vpn::mem::{framed, sink, source, unframe, wishes, MemSink, Source, ASK};
use crate::vpn::{open, Ended};
use citadel_io::tokio;
use citadel_vpn::{Grant, Records};
use futures::channel::mpsc::{UnboundedReceiver, UnboundedSender};
use std::time::Duration;

const LOW: u64 = 3;
const HIGH: u64 = 9;
/// How long a decision may take that must come.
const SOON: Duration = Duration::from_secs(5);
const QUIET: Duration = Duration::from_millis(200);

/// A tunnel's ends toward a peer, and the peer's side of them.
struct Line {
    ends: (NoLoopSource<Source, MemSink>, NoLoopSink<MemSink>),
    says: UnboundedSender<io::Result<Packet>>,
    hears: UnboundedReceiver<Packet>,
}

fn line(me: u64, peer: u64) -> Line {
    let (says, from_peer) = source();
    let (to_peer, hears) = sink(1200);
    Line {
        ends: no_loop((me, peer), (from_peer, to_peer)),
        says,
        hears,
    }
}

impl Line {
    fn say(&self, frame: Frame) {
        self.says.unbounded_send(framed(&frame)).unwrap();
    }

    async fn hears(&mut self) -> Frame {
        let heard = tokio::time::timeout(SOON, self.hears.next()).await;
        unframe(heard.expect("nothing was said").expect("the line ended"))
    }

    /// The next frame the peer hears that is no ask.
    async fn answered(&mut self) -> Frame {
        loop {
            let frame = self.hears().await;
            if !matches!(frame, Frame::Ask(_)) {
                return frame;
            }
        }
    }
}

fn granted() -> Frame {
    Frame::Grant(Grant {
        v4: Some(("10.77.0.2".parse().unwrap(), 16)),
        v6: None,
        resolvers: vec![],
        routes: vec![],
        mtu: 1280,
        round: 0,
        records: Records::Counts,
    })
}

/// A tunnel through a peer is open: whichever cid is the lower, the peer's own ask is refused
/// and the tunnel goes on.
#[tokio::test]
async fn an_exit_that_asks_to_go_through_its_own_client_is_refused() {
    for (me, peer) in [(LOW, HIGH), (HIGH, LOW)] {
        let mut line = line(me, peer);
        line.say(granted());
        let _grant = open(&mut line.ends, wishes()).await.unwrap();
        line.say(Frame::Ask(ASK));
        let quiet = tokio::time::timeout(QUIET, line.ends.0.next()).await;
        assert!(quiet.is_err(), "the tunnel heard of it: {quiet:?}");
        let answer = line.answered().await;
        assert_eq!(answer, Frame::Refuse(RefuseReason::WouldLoop));
    }
}

/// Two nodes that serve each other turn on through each other at the same moment. The lower
/// cid's ask goes on until it is answered; the higher's ends, which frees its connection to
/// serve the other. Control: have both give way, or both go on, and one half goes red.
#[tokio::test]
async fn of_two_that_ask_at_once_the_lower_goes_on() {
    let mut low = line(LOW, HIGH);
    low.say(Frame::Ask(ASK));
    let going = tokio::time::timeout(QUIET, open(&mut low.ends, wishes())).await;
    assert!(going.is_err(), "the lower gave way: {going:?}");
    let answer = low.answered().await;
    assert_eq!(answer, Frame::Refuse(RefuseReason::WouldLoop));

    let mut high = line(HIGH, LOW);
    high.say(Frame::Ask(ASK));
    let gave_way = tokio::time::timeout(SOON, open(&mut high.ends, wishes()));
    let gave_way = gave_way.await.expect("the higher went on asking");
    assert!(
        matches!(gave_way, Err(Ended::Refused(RefuseReason::WouldLoop))),
        "{gave_way:?}"
    );
}
