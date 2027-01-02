//! A client that joins again (a recovered connection, a second device's session) replaces its
//! first stream, and that stream's end, or a late packet from it, must not reach the new one.

use super::exec_tests::{offer, Egress};
use super::mem::{framed, sink, source, unframe, v4, v6, wishes, MemSink, Source, ASK};
use super::{exec, open, ClientStream, ExecPolicy};
use citadel_io::tokio;
use citadel_vpn::{Frame, IpNet, Packet, RefuseReason, Standing};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::StreamExt;
use std::time::Duration;

#[tokio::test]
async fn the_first_streams_end_leaves_the_client_that_replaced_it_served() {
    let (requests, _egress_saw) = sink(usize::MAX);
    let (_respond, responses) = source();
    let (join, clients) = unbounded();
    let policy = ExecPolicy {
        offer: offer(),
        block_internal: true,
        open: Default::default(),
        records_by_default: Box::pin(futures::stream::pending()),
    };
    let _exit = tokio::spawn(exec(
        clients,
        Egress(requests, responses),
        policy,
        super::exec_records_tests::recording(0).0,
    ));

    let (first_in, first_source) = source();
    let (first_sink, _first_heard) = sink(1200);
    join.unbounded_send(ClientStream {
        cid: 7,
        standing: Standing::Served,
        source: first_source,
        sink: first_sink,
    })
    .unwrap();

    let (to_exit, second_source) = source();
    let (exit_out, from_exit) = unbounded();
    join.unbounded_send(ClientStream {
        cid: 7,
        standing: Standing::Served,
        source: second_source,
        sink: MemSink {
            tx: exit_out,
            budget: Ok(1200),
        },
    })
    .unwrap();
    // Both joined before the first ends.
    tokio::time::sleep(Duration::from_millis(50)).await;
    drop(first_in);
    tokio::time::sleep(Duration::from_millis(50)).await;

    let mut ends = (
        from_exit.map(Ok),
        MemSink {
            tx: forward(to_exit),
            budget: Ok(1200),
        },
    );
    let granted = tokio::time::timeout(Duration::from_secs(5), open(&mut ends, wishes())).await;
    assert!(
        matches!(granted, Ok(Ok(_))),
        "the second stream went unanswered: {granted:?}"
    );
}

/// A sink of packets onto `source`'s sender, as `Ok` items.
fn forward(
    into: futures::channel::mpsc::UnboundedSender<std::io::Result<citadel_vpn::Packet>>,
) -> futures::channel::mpsc::UnboundedSender<citadel_vpn::Packet> {
    let (tx, mut rx) = unbounded::<citadel_vpn::Packet>();
    let _pump = tokio::spawn(async move {
        while let Some(packet) = rx.next().await {
            if into.unbounded_send(Ok(packet)).is_err() {
                return;
            }
        }
    });
    tx
}

const SITE: [u8; 4] = [93, 184, 216, 34];
const V6_SITE: &str = "2001:4860::8888";

/// The IPv6 address the exit grants account `cid`.
fn granted_v6(cid: u64) -> String {
    format!("fd00:77::{cid}")
}

/// Longer than anything in memory takes, for what must not arrive.
const QUIET: Duration = Duration::from_millis(200);

/// An exit in memory, and what its egress saw.
struct Exit {
    join: UnboundedSender<ClientStream<Source, MemSink>>,
    egress_saw: UnboundedReceiver<Packet>,
    respond: UnboundedSender<std::io::Result<Packet>>,
}

/// A member's side of one connection to it.
struct Member {
    to_exit: UnboundedSender<std::io::Result<Packet>>,
    heard: UnboundedReceiver<Packet>,
}

impl Exit {
    fn start() -> Self {
        let (requests, egress_saw) = sink(usize::MAX);
        let (respond, responses) = source();
        let (join, clients) = unbounded();
        let mut offer = offer();
        offer.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
        let policy = ExecPolicy {
            offer,
            block_internal: true,
            open: Default::default(),
            records_by_default: Box::pin(futures::stream::pending()),
        };
        let recording = super::exec_records_tests::recording(0).0;
        let egress = Egress(requests, responses);
        let _exit = tokio::spawn(exec(clients, egress, policy, recording));
        Self {
            join,
            egress_saw,
            respond,
        }
    }

    fn joined(&self, cid: u64, standing: Standing) -> Member {
        let (to_exit, source) = source();
        let (sink, heard) = sink(1200);
        let client = ClientStream {
            cid,
            standing,
            source,
            sink,
        };
        self.join.unbounded_send(client).unwrap();
        Member { to_exit, heard }
    }
}

impl Member {
    fn send(&self, frame: Frame) {
        let packet = framed(&frame).unwrap();
        self.to_exit.unbounded_send(Ok(packet)).unwrap();
    }

    async fn granted(&mut self) -> [u8; 4] {
        self.send(Frame::Ask(ASK));
        match unframe(self.heard.next().await.unwrap()) {
            Frame::Grant(grant) => grant.v4.unwrap().0.octets(),
            other => panic!("not granted: {other:?}"),
        }
    }
}

/// Control: let a join close the member's tunnel and neither packet arrives until the next
/// keep-alive, up to twenty seconds later.
#[tokio::test]
async fn a_member_that_joins_again_carries_on_without_asking() {
    let mut exit = Exit::start();
    let me = exit.joined(7, Standing::Served).granted().await;
    let mut again = exit.joined(7, Standing::Served);
    let (out, back) = (v4(me, SITE, 100), v4(SITE, me, 90));
    again.send(Frame::Packet(out.0.clone().freeze()));
    let sent = tokio::time::timeout(QUIET, exit.egress_saw.next()).await;
    assert_eq!(sent.expect("its packet was dropped").unwrap(), out);
    exit.respond.unbounded_send(Ok(back.clone())).unwrap();
    let heard = tokio::time::timeout(QUIET, again.heard.next()).await;
    let heard = unframe(heard.expect("its reply was dropped").unwrap());
    assert_eq!(heard, Frame::Packet(back.0.freeze()));
}

/// Control: leave its tunnel open as it joins refused and its packet still goes out.
#[tokio::test]
async fn a_member_that_joins_again_refused_has_no_tunnel_left() {
    let mut exit = Exit::start();
    let me = exit.joined(7, Standing::Served).granted().await;
    let mut again = exit.joined(7, Standing::NotForYou);
    again.send(Frame::Packet(v4(me, SITE, 100).0.freeze()));
    let sent = tokio::time::timeout(QUIET, exit.egress_saw.next()).await;
    assert!(sent.is_err(), "its packet went out: {sent:?}");
    again.send(Frame::Ask(ASK));
    let heard = unframe(again.heard.next().await.unwrap());
    assert_eq!(heard, Frame::Refuse(RefuseReason::NotForYou));
}

/// Two members served at once: a packet from one that names the other's address as its own does
/// not go out, in either family, and what comes back for that address is the other's.
#[tokio::test]
async fn a_member_cannot_send_from_anothers_address() {
    let mut exit = Exit::start();
    let (mut mine, mut theirs) = (
        exit.joined(7, Standing::Served),
        exit.joined(8, Standing::Served),
    );
    let (me, them) = (mine.granted().await, theirs.granted().await);
    assert_ne!(me, them);
    mine.send(Frame::Packet(v4(them, SITE, 80).0.freeze()));
    mine.send(Frame::Packet(v6(&granted_v6(8), V6_SITE).0.freeze()));
    let true_ones = [v4(me, SITE, 60), v6(&granted_v6(7), V6_SITE)];
    for packet in &true_ones {
        mine.send(Frame::Packet(packet.0.clone().freeze()));
        let sent = tokio::time::timeout(QUIET, exit.egress_saw.next()).await;
        assert_eq!(sent.expect("its own went").unwrap(), *packet);
    }
    let back = v4(SITE, them, 90);
    exit.respond.unbounded_send(Ok(back.clone())).unwrap();
    let heard = unframe(theirs.heard.next().await.unwrap());
    assert_eq!(heard, Frame::Packet(back.0.freeze()));
    assert!(mine.heard.try_recv().is_err());
}
