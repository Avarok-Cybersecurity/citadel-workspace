//! What the exit records (07 §7.7): the bytes the meter passed, both ways, under the client's
//! CID, one line per member per day, written when the day turns by the clock and when the exit
//! stops; nothing refused is counted.

use super::exec_tests::{offer, Egress};
use super::mem::{framed, sink, source, unframe, v4, wishes, MemSink};
use super::mem_disk::Disk;
use super::{
    exec, open, ClientStream, ConnectionRecording, ExecPolicy, Recording, RecordsPort, WallClock,
};
use citadel_io::tokio;
use citadel_vpn::{Frame, MemberDay, Packet, PerMember, Standing};
use futures::channel::mpsc::{unbounded, UnboundedSender};
use futures::StreamExt;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const DAY: u64 = 24 * 60 * 60;
const SITE: [u8; 4] = [93, 184, 216, 34];

/// A wall clock the test sets, in seconds since the epoch.
#[derive(Clone)]
pub(super) struct Clock(Arc<AtomicU64>);

impl Clock {
    pub(super) fn set(&self, secs: u64) {
        self.0.store(secs, Ordering::SeqCst);
    }
}

impl WallClock for Clock {
    fn since_epoch(&self) -> Duration {
        Duration::from_secs(self.0.load(Ordering::SeqCst))
    }
}

/// Every line the exit wrote.
#[derive(Clone, Default)]
pub(super) struct Lines(Arc<Mutex<Vec<MemberDay>>>);

impl Lines {
    pub(super) fn written(&self) -> Vec<MemberDay> {
        self.0.lock().unwrap().clone()
    }

    /// Waits up to two seconds for `n` lines.
    async fn wait_for(&self, n: usize) -> Vec<MemberDay> {
        for _ in 0..200 {
            if self.written().len() >= n {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        self.written()
    }
}

impl RecordsPort for Lines {
    fn write(&mut self, day: MemberDay) {
        self.0.lock().unwrap().push(day);
    }
}

/// Recording at `secs` since the epoch, looking for a finished day every ten milliseconds.
pub(super) fn recording(secs: u64) -> (Recording, Clock, Lines) {
    recording_on(secs, Disk::default())
}

/// As [`recording`], connections on `disk`: up to 1 MB of them, each member's four at a time and
/// ten new ones a second.
pub(super) fn recording_on(secs: u64, disk: Disk) -> (Recording, Clock, Lines) {
    let clock = Clock(Arc::new(AtomicU64::new(secs)));
    let lines = Lines::default();
    let recording = Recording {
        clock: Box::new(clock.clone()),
        port: Box::new(lines.clone()),
        every: Duration::from_millis(10),
        connections: ConnectionRecording {
            files: Box::new(disk),
            most_bytes: 1_000_000,
            per_member: PerMember {
                open: 4,
                new_per_second: 10,
            },
            every: Duration::from_millis(10),
        },
    };
    (recording, clock, lines)
}

/// A running exit with client 7 granted an address, after one passed packet each way (1280
/// out, 1000 back), one the table refused (600) and one more passed (100 out).
struct Running {
    respond: UnboundedSender<std::io::Result<Packet>>,
    exit: tokio::task::JoinHandle<super::Ended>,
    _held: Box<dyn std::any::Any + Send>,
}

async fn running(recording: Recording) -> Running {
    let (requests, mut egress_saw) = sink(usize::MAX);
    let (respond, responses) = source();
    let (join, clients) = unbounded();
    let (to_exit, exit_in) = unbounded::<Packet>();
    let (exit_out, from_exit) = unbounded::<Packet>();
    join.unbounded_send(ClientStream {
        cid: 7,
        standing: Standing::Served,
        source: exit_in.map(Ok),
        sink: MemSink {
            tx: exit_out,
            budget: Ok(1200),
        },
    })
    .unwrap();
    let policy = ExecPolicy {
        offer: offer(),
        block_internal: true,
        open: Default::default(),
        records_by_default: Box::pin(futures::stream::pending()),
    };
    let exit = tokio::spawn(exec(
        clients,
        Egress(requests, responses),
        policy,
        recording,
    ));
    let client_sink = MemSink {
        tx: to_exit.clone(),
        budget: Ok(1200),
    };
    let mut citadel = (from_exit.map(Ok), client_sink);
    let grant = open(&mut citadel, wishes()).await.unwrap();
    let me = grant.v4.unwrap().0.octets();
    let send = |frame: Frame| to_exit.unbounded_send(framed(&frame).unwrap()).unwrap();

    send(Frame::Packet(v4(me, SITE, 1280).0.freeze()));
    assert_eq!(egress_saw.next().await.unwrap(), v4(me, SITE, 1280));
    respond.unbounded_send(Ok(v4(SITE, me, 1000))).unwrap();
    let heard = citadel.0.next().await.unwrap().unwrap();
    assert!(matches!(unframe(heard), Frame::Packet(_)));
    send(Frame::Packet(v4([10, 77, 0, 99], SITE, 600).0.freeze()));
    send(Frame::Packet(v4(me, SITE, 100).0.freeze()));
    assert_eq!(egress_saw.next().await.unwrap(), v4(me, SITE, 100));
    Running {
        respond,
        exit,
        _held: Box::new((join, to_exit, citadel, egress_saw)),
    }
}

fn carried(day: u64, bytes: u64) -> MemberDay {
    MemberDay {
        day,
        member: 7,
        bytes,
    }
}

#[tokio::test]
async fn a_day_that_falls_silent_is_still_written_once_when_the_clock_turns() {
    let (recording, clock, lines) = recording(100 * DAY + 5);
    let run = running(recording).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(lines.written().is_empty(), "the day has not finished");
    clock.set(101 * DAY + 1);
    assert_eq!(
        lines.wait_for(1).await,
        vec![carried(100, 1280 + 1000 + 100)],
        "both ways, what passed only"
    );
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(lines.written().len(), 1, "a day is written once");
    drop(run);
}

#[tokio::test]
async fn a_clean_stop_writes_the_day_that_has_not_finished() {
    let (recording, _clock, lines) = recording(100 * DAY + 5);
    let run = running(recording).await;
    drop(run.respond);
    assert!(matches!(run.exit.await.unwrap(), super::Ended::ServeEnded));
    assert_eq!(lines.written(), vec![carried(100, 1280 + 1000 + 100)]);
}
