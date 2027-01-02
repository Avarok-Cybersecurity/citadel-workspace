//! A running exit and its members, for the tests of what it records.

use super::exec_records_tests::{recording_on, Clock};
use super::exec_tests::{offer, Egress};
use super::mem::{framed, sink, source, unframe, v4, MemSink, ASK};
use super::mem_disk::Disk;
use super::{exec, ClientStream, Ended, ExecPolicy};
use citadel_io::tokio;
use citadel_vpn::{Ask, Frame, Grant, Packet, Records, RecordsChoice, RecordsOffer, Standing};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::StreamExt;
use std::io;
use std::time::Duration;

pub(super) const DAY: u64 = 20_000;
pub(super) const NOON: u64 = DAY * 86_400 + 43_200;
pub(super) const SITE: [u8; 4] = [93, 184, 216, 34];
pub(super) const KEPT: Records = Records::Connections { days: 9 };
pub(super) const SOON: Duration = Duration::from_secs(5);
/// Long against the ten milliseconds between two writes.
pub(super) const QUIET: Duration = Duration::from_millis(150);

pub(super) struct Exit {
    pub(super) join: UnboundedSender<ClientStream<super::mem::Source, MemSink>>,
    pub(super) to_internet: UnboundedReceiver<Packet>,
    pub(super) from_internet: UnboundedSender<io::Result<Packet>>,
    /// Changes the setting its followers are recorded by.
    pub(super) setting: UnboundedSender<bool>,
    pub(super) clock: Clock,
    pub(super) runs: tokio::task::JoinHandle<Ended>,
}

pub(super) struct Member {
    pub(super) says: UnboundedSender<io::Result<Packet>>,
    pub(super) hears: UnboundedReceiver<Packet>,
    pub(super) me: [u8; 4],
}

/// An exit whose setting is `on`, its records on `disk` up to `most_bytes`.
pub(super) fn exit(on: bool, disk: &Disk, most_bytes: u64) -> Exit {
    let (requests, to_internet) = sink(usize::MAX);
    let (from_internet, responses) = source();
    let (join, clients) = unbounded();
    let (mut recording, clock, _) = recording_on(NOON, disk.clone());
    recording.connections.most_bytes = most_bytes;
    let mut offer = offer();
    offer.records = RecordsOffer { on, days: 9 };
    let (setting, changes) = unbounded();
    let policy = ExecPolicy {
        offer,
        block_internal: true,
        open: Default::default(),
        records_by_default: changes.boxed(),
    };
    let egress = Egress(requests, responses);
    Exit {
        join,
        to_internet,
        from_internet,
        setting,
        clock,
        runs: tokio::spawn(exec(clients, egress, policy, recording)),
    }
}

/// A TCP packet between `me` and port `port` of the site, `out` or back.
pub(super) fn tcp(me: [u8; 4], port: u16, out: bool, len: usize) -> Packet {
    let (src, dst) = if out { (me, SITE) } else { (SITE, me) };
    let mut packet = v4(src, dst, len);
    let (from, to) = if out { (50_000, port) } else { (port, 50_000) };
    packet.0[9] = 6;
    packet.0[20..22].copy_from_slice(&u16::to_be_bytes(from));
    packet.0[22..24].copy_from_slice(&u16::to_be_bytes(to));
    packet
}

impl Exit {
    pub(super) fn member(&self, cid: u64) -> Member {
        let (says, exit_in) = source();
        let (exit_out, hears) = sink(1200);
        let client = ClientStream {
            cid,
            standing: Standing::Served,
            source: exit_in,
            sink: exit_out,
        };
        self.join.unbounded_send(client).unwrap();
        Member {
            says,
            hears,
            me: [0; 4],
        }
    }

    /// Whether what `member` sends to `port` of the site comes out within a moment.
    pub(super) async fn passes(&mut self, member: &Member, port: u16, len: usize) -> bool {
        let packet = tcp(member.me, port, true, len);
        member.say(Frame::Packet(packet.0.clone().freeze()));
        let out = tokio::time::timeout(QUIET, self.to_internet.next()).await;
        out.is_ok_and(|came| came.unwrap() == packet)
    }
}

impl Member {
    pub(super) fn say(&self, frame: Frame) {
        self.says.unbounded_send(framed(&frame)).unwrap();
    }

    pub(super) async fn hear(&mut self) -> Frame {
        let heard = tokio::time::timeout(SOON, self.hears.next()).await;
        unframe(heard.expect("the exit answers").unwrap())
    }

    /// Asks until it is answered: an exit says nothing before it looked at its files.
    pub(super) async fn ask(&mut self, records: RecordsChoice, round: u64) -> Frame {
        let ask = Ask {
            records,
            round,
            ..ASK
        };
        loop {
            self.say(Frame::Ask(ask));
            if let Ok(heard) = tokio::time::timeout(QUIET, self.hears.next()).await {
                return unframe(heard.unwrap());
            }
        }
    }

    pub(super) async fn granted(&mut self, records: RecordsChoice, round: u64) -> Grant {
        match self.ask(records, round).await {
            Frame::Grant(grant) => {
                self.me = grant.v4.unwrap().0.octets();
                grant
            }
            other => panic!("not granted: {other:?}"),
        }
    }
}

/// The records of `DAY` once there are `n`, without the two lines above them.
pub(super) async fn records(disk: &Disk, n: usize) -> Vec<String> {
    for _ in 0..200 {
        if disk.lines(DAY).len() >= n + 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    disk.lines(DAY).split_off(2.min(disk.lines(DAY).len()))
}
