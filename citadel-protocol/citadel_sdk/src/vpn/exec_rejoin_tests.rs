//! A client that joins again (a recovered connection, a second device's session) replaces its
//! first stream, and that stream's end, or a late packet from it, must not reach the new one.

use super::exec_tests::{offer, Egress};
use super::mem::{sink, source, MemSink};
use super::{exec, open, ClientStream, ExecPolicy};
use citadel_io::tokio;
use citadel_vpn::Want;
use futures::channel::mpsc::unbounded;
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
        in_audience: true,
        source: first_source,
        sink: first_sink,
    })
    .unwrap();

    let (to_exit, second_source) = source();
    let (exit_out, from_exit) = unbounded();
    join.unbounded_send(ClientStream {
        cid: 7,
        in_audience: true,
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
    let granted =
        tokio::time::timeout(Duration::from_secs(5), open(&mut ends, Want::Everything)).await;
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
