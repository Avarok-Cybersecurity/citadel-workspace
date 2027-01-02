//! A member's tunnels one after another on one connection: the exit answers each ask anew,
//! counts what all of them carried, and completes no packet across two of them.

use super::exec_records_tests::recording;
use super::exec_tests::{offer, Egress};
use super::mem::{framed, sink, source, unframe, v4, wishes, MemSink, ASK};
use super::{exec, open, ClientStream, Ended, ExecPolicy};
use citadel_io::tokio;
use citadel_vpn::{outbound, CloseReason, Frame, MemberDay, Packet, Standing};
use futures::channel::mpsc::unbounded;
use futures::StreamExt;
use std::time::Duration;

const DAY: u64 = 24 * 60 * 60;
const SITE: [u8; 4] = [93, 184, 216, 34];

/// Controls: remove the client on its `Close` and the second ask goes unanswered; keep the
/// reassembler across tunnels and the first one's half completes the second's packet; reset it at
/// every ask and the keep-alive between two halves loses the packet; ignore the `Close` in the
/// table and the packet after it goes out and is counted.
#[tokio::test]
async fn a_second_tunnel_on_the_same_connection_is_granted_counted_and_its_own() {
    let (requests, mut egress_saw) = sink(usize::MAX);
    let (respond, responses) = source();
    let (join, clients) = unbounded();
    let (to_exit, exit_in) = unbounded::<Packet>();
    let (exit_out, from_exit) = unbounded::<Packet>();
    let budget = Ok(1200);
    let client = ClientStream {
        cid: 7,
        standing: Standing::Served,
        source: exit_in.map(Ok),
        sink: MemSink {
            tx: exit_out,
            budget,
        },
    };
    join.unbounded_send(client).unwrap();
    let policy = ExecPolicy {
        offer: offer(),
        block_internal: true,
        open: Default::default(),
        records_by_default: Box::pin(futures::stream::pending()),
    };
    let (recorded, _clock, lines) = recording(100 * DAY);
    let egress = Egress(requests, responses);
    let exit = tokio::spawn(exec(clients, egress, policy, recorded));
    let send = |frame: Frame| to_exit.unbounded_send(framed(&frame).unwrap()).unwrap();
    let tx = to_exit.clone();
    let mut ends = (from_exit.map(Ok), MemSink { tx, budget });

    let first = open(&mut ends, wishes()).await.unwrap();
    let me = first.v4.unwrap().0.octets();
    let packet = |len: usize| v4(me, SITE, len).0.freeze();
    send(Frame::Packet(packet(100)));
    assert_eq!(egress_saw.next().await.unwrap(), v4(me, SITE, 100));
    let halves = |to: [u8; 4]| outbound(v4(me, to, 1280).0.freeze(), 1200, 0).unwrap();
    // The first tunnel's packet is cut in half by its end.
    send(halves([1, 1, 1, 1])[0].clone());
    send(Frame::Close(CloseReason::PathTooNarrow));
    send(Frame::Packet(packet(300)));

    let second = open(&mut ends, wishes()).await.unwrap();
    assert_eq!(second, first, "the same address, granted again");
    let [first_half, second_half] = halves(SITE).try_into().expect("two halves");
    send(first_half);
    send(Frame::Ask(ASK));
    send(second_half);
    let whole = tokio::time::timeout(Duration::from_secs(5), egress_saw.next()).await;
    let whole = whole.expect("the first tunnel's half spoiled the second's packet");
    assert_eq!(whole.unwrap(), v4(me, SITE, 1280));
    let kept_alive = unframe(ends.0.next().await.unwrap().unwrap());
    assert_eq!(kept_alive, Frame::Grant(first));
    respond.unbounded_send(Ok(v4(SITE, me, 500))).unwrap();
    let back = unframe(ends.0.next().await.unwrap().unwrap());
    assert_eq!(back, Frame::Packet(v4(SITE, me, 500).0.freeze()));

    drop(respond);
    assert!(matches!(exit.await.unwrap(), Ended::ServeEnded));
    let day = MemberDay {
        day: 100,
        member: 7,
        bytes: 100 + 1280 + 500,
    };
    assert_eq!(lines.written(), vec![day], "both tunnels, nothing between");
}
