//! A heal under a running pipeline, in memory: the ends the restored channel gives take over.

use super::heal::healing;
use super::mem::{framed, sink, source, unframe, v4, MemSink, Source};
use super::Budget;
use citadel_io::tokio;
use citadel_vpn::Frame;
use futures::channel::mpsc::unbounded;
use futures::{SinkExt, StreamExt};

const ME: [u8; 4] = [10, 77, 0, 2];
const SITE: [u8; 4] = [93, 184, 216, 34];

#[tokio::test]
async fn a_restored_pair_takes_over_both_directions() {
    let (first_in, first_source) = source();
    let (first_sink, mut first_out) = sink(1200);
    let (restore, restored) = unbounded::<(Source, MemSink, ())>();
    let (mut packets, mut out) = healing(first_source, first_sink, restored);

    let hello = framed(&Frame::Packet(v4(SITE, ME, 60).0.freeze())).unwrap();
    first_in.unbounded_send(Ok(hello.clone())).unwrap();
    assert_eq!(packets.next().await.unwrap().unwrap(), hello);
    out.send(hello.clone()).await.unwrap();
    assert_eq!(first_out.next().await.unwrap(), hello);

    // The route heals: a new pair, with a narrower budget, while the old one still stands.
    let (second_in, second_source) = source();
    let (second_sink, mut second_out) = sink(900);
    restore
        .unbounded_send((second_source, second_sink, ()))
        .unwrap();
    second_in.unbounded_send(Ok(hello.clone())).unwrap();
    assert_eq!(packets.next().await.unwrap().unwrap(), hello);
    assert_eq!(out.budget(), Ok(900), "the live budget is the new path's");
    out.send(hello.clone()).await.unwrap();
    assert_eq!(unframe(second_out.next().await.unwrap()), unframe(hello));
    assert!(
        first_out.try_recv().is_err(),
        "nothing more went the old way"
    );

    // Once no pair can follow and the current source ends, the ends end.
    drop((first_in, restore, second_in));
    assert!(packets.next().await.is_none());
}
