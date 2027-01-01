use super::*;
use crate::proto::misc::datagram_backlog::SendsDatagrams;
use crate::proto::outbound_sender::unbounded;
use bytes::BytesMut;
use citadel_types::crypto::SecurityLevel;
use futures::Sink;
use std::pin::Pin;
use std::time::Duration;

/// Long enough for a task that can go on to do so.
const A_WHILE: Duration = Duration::from_millis(50);

fn payload(lane: DatagramLane, n: u8) -> UdpQueueItem {
    UdpQueueItem {
        cmd_aux: 0,
        level: SecurityLevel::Standard,
        lane,
        payload: BytesMut::from(&[n][..]),
    }
}

/// A link that is full for all but paced datagrams, and for those too when `dead`.
struct FullLink {
    dead: bool,
}

impl Sink<Bytes> for FullLink {
    type Error = NetworkError;

    fn poll_ready(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), NetworkError>> {
        Poll::Pending
    }

    fn start_send(self: Pin<&mut Self>, _: Bytes) -> Result<(), NetworkError> {
        panic!("the link took nothing")
    }

    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), NetworkError>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), NetworkError>> {
        Poll::Ready(Ok(()))
    }
}

impl UdpSink for FullLink {
    fn poll_paced_ready(&mut self, _: &mut Context<'_>) -> Poll<Result<(), NetworkError>> {
        match self.dead {
            true => Poll::Pending,
            false => Poll::Ready(Ok(())),
        }
    }

    fn send_paced(&mut self, _: Bytes) -> Result<(), NetworkError> {
        Ok(())
    }

    fn round_trip(&self) -> Option<Duration> {
        None
    }
}

#[citadel_io::tokio::test]
async fn a_sender_that_waits_for_room_is_paced_by_the_sink() {
    let backlogs = Arc::new(Backlogs::default());
    let backlog = backlogs.of(DatagramLane::Waits);
    backlog.room().await.unwrap();
    backlog.added();
    backlog.room().await.expect("one waiting is few");
    backlog.added();
    assert!(
        citadel_io::time::timeout(A_WHILE, backlog.room())
            .await
            .is_err(),
        "the link has not taken the first yet"
    );
    backlogs
        .of(DatagramLane::Paced)
        .room()
        .await
        .expect("what waits takes no room from what is paced");
    let (room, ()) = citadel_io::tokio::join!(backlog.room(), async { backlog.done(1) });
    room.unwrap();
}

#[citadel_io::tokio::test]
async fn whoever_waits_is_told_when_nothing_will_be_sent_any_more() {
    for lane in [DatagramLane::Waits, DatagramLane::Paced] {
        let backlogs = Arc::new(Backlogs::default());
        let sends = SendsDatagrams(backlogs.clone());
        let backlog = backlogs.of(lane);
        backlog.added();
        backlog.added();
        let (room, ()) = citadel_io::tokio::join!(backlog.room(), async { drop(sends) });
        assert!(room.is_err(), "{lane:?}");
    }
}

#[citadel_io::tokio::test]
async fn a_paced_payload_goes_while_an_earlier_one_waits_for_room() {
    let (tx, mut rx) = unbounded();
    let mut pending = Pending::new(Arc::default(), Arc::default());
    let mut incoming = Incoming(Some(&mut rx));
    let mut link = FullLink { dead: false };
    tx.unbounded_send(payload(DatagramLane::Waits, 1)).unwrap();
    incoming.take_available(&mut pending);

    let next = async {
        loop {
            match incoming.next_turn(&mut link, &mut pending).await {
                Turn::Arrived => continue,
                turn => break turn,
            }
        }
    };
    let later = async {
        citadel_io::tokio::task::yield_now().await;
        tx.unbounded_send(payload(DatagramLane::Paced, 2)).unwrap();
    };
    let (turn, ()) = citadel_io::tokio::join!(citadel_io::time::timeout(A_WHILE, next), later);

    let turn = turn.expect("it does not wait behind the first");
    assert!(matches!(turn, Turn::Take(DatagramLane::Paced)));
}

/// How many payloads of `lane` a link that takes nothing leaves queued, and the first of them.
async fn kept(lane: DatagramLane, given: usize) -> (usize, u8, u64) {
    let (tx, mut rx) = unbounded();
    let backlogs = Arc::new(Backlogs::default());
    let mut pending = Pending::new(Arc::default(), backlogs.clone());
    let mut incoming = Incoming(Some(&mut rx));
    for n in 0..given {
        backlogs.of(lane).added();
        tx.unbounded_send(payload(lane, (n % 251) as u8)).unwrap();
    }
    let mut link = FullLink { dead: true };
    let stalled = async {
        loop {
            incoming.next_turn(&mut link, &mut pending).await;
        }
    };
    let _: Result<(), _> = citadel_io::time::timeout(A_WHILE, stalled).await;
    let dropped = pending.dropped.load(Ordering::Relaxed);
    let queue = &pending.lane(lane).payloads;
    (queue.len(), queue[0].payload[0], dropped)
}

#[citadel_io::tokio::test]
async fn a_stalled_sink_keeps_the_newest_payloads_and_no_more() {
    let most = UDP_OUTBOUND_MAX_QUEUED;
    assert_eq!(kept(DatagramLane::Waits, most + 10).await, (most, 10, 10));
    let most = MOST_PACED_QUEUED;
    assert_eq!(kept(DatagramLane::Paced, most + 10).await, (most, 10, 10));
}

/// A channel whose carrier ended goes on with the next one: what the first left unsent takes no
/// room there, and is counted as dropped.
#[citadel_io::tokio::test]
async fn what_a_carrier_leaves_unsent_takes_no_room_on_the_next() {
    let backlogs = Arc::new(Backlogs::default());
    let dropped = Arc::new(AtomicU64::new(0));
    let mut pending = Pending::new(dropped.clone(), backlogs.clone());
    for lane in [DatagramLane::Waits, DatagramLane::Paced] {
        for byte in 0..2 {
            backlogs.of(lane).added();
            pending.push(payload(lane, byte));
        }
    }
    pending
        .lane(DatagramLane::Waits)
        .sealed
        .push_back(bytes::Bytes::from_static(b"sealed"));
    backlogs.of(DatagramLane::Waits).added();
    drop(pending);
    assert_eq!(dropped.load(std::sync::atomic::Ordering::Relaxed), 5);
    for lane in [DatagramLane::Waits, DatagramLane::Paced] {
        let room = backlogs.of(lane).room();
        let room = citadel_io::time::timeout(A_WHILE, room).await;
        room.expect("what was left still counts").unwrap();
    }
}
