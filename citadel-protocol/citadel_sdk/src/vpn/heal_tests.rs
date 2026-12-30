//! A heal under a running pipeline, in memory: the ends the restored channel gives take over.

use super::heal::healing;
use super::mem::{framed, sink, source, unframe, v4, MemSink, Source};
use super::Budget;
use citadel_io::tokio;
use citadel_types::proto::vpn::VpnPathRefusal;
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

/// A route that is made again closes the old pair before the new one is here: what is sent
/// meanwhile is lost, as a datagram is, and the tunnel goes on.
#[tokio::test]
async fn a_frame_sent_between_two_routes_is_lost_and_ends_nothing() {
    let (first_in, first_source) = source();
    let (first_sink, first_out) = sink(1200);
    let (restore, restored) = unbounded::<(Source, MemSink, ())>();
    let (mut packets, mut out) = healing(first_source, first_sink, restored);
    let hello = framed(&Frame::Packet(v4(SITE, ME, 60).0.freeze())).unwrap();
    drop((first_in, first_out));
    out.send(hello.clone()).await.unwrap();

    let (second_in, second_source) = source();
    let (second_sink, mut second_out) = sink(1200);
    restore
        .unbounded_send((second_source, second_sink, ()))
        .unwrap();
    second_in.unbounded_send(Ok(hello.clone())).unwrap();
    assert_eq!(packets.next().await.unwrap().unwrap(), hello);
    out.send(hello.clone()).await.unwrap();
    assert_eq!(second_out.next().await.unwrap(), hello);

    // No pair can follow: the end of this one is said.
    drop((restore, second_in, second_out));
    assert!(packets.next().await.is_none());
    assert!(out.send(hello).await.is_err());
}

/// Nobody takes a newer pair over any more, or the path refuses VPN: neither is a gap.
#[tokio::test]
async fn a_send_that_no_newer_route_can_mend_is_an_error() {
    let hello = framed(&Frame::Packet(v4(SITE, ME, 60).0.freeze())).unwrap();
    for reads in [true, false] {
        let (_first_in, first_source) = source();
        let (mut first_sink, first_out) = sink(1200);
        if reads {
            first_sink.budget = Err(VpnPathRefusal::RelayNotOurs {
                path: citadel_proto::prelude::PathKind::Turn,
            });
        }
        let (_restore, restored) = unbounded::<(Source, MemSink, ())>();
        let (packets, mut out) = healing(first_source, first_sink, restored);
        let _reader = reads.then_some(packets);
        drop(first_out);
        assert!(out.send(hello.clone()).await.is_err(), "read: {reads}");
    }
}

/// The pair a peer's next connection gives takes over too (the agent hands them on so).
#[cfg(feature = "localhost-testing")]
mod wants {
    use super::*;
    use crate::vpn::Wants;
    use citadel_proto::prelude::VpnWant;
    use citadel_proto::test_hooks::vpn_want::WantedConnection;
    use std::sync::Arc;

    struct On(MemSink, Arc<WantedConnection>);

    impl Budget for On {
        fn budget(&self) -> Result<usize, VpnPathRefusal> {
            self.0.budget()
        }
    }

    impl Wants for On {
        fn want(&self) -> VpnWant {
            self.1.want()
        }
    }

    #[tokio::test]
    async fn a_want_moves_to_the_connection_of_the_newer_pair() {
        let connection = || Arc::new(WantedConnection::on_the_server_relay());
        let (first, second) = (connection(), connection());
        let (first_in, first_source) = source();
        let (restore, restored) = unbounded::<(Source, On, ())>();
        let on_first = On(sink(1200).0, first.clone());
        let (mut packets, out) = healing(first_source, on_first, restored);
        let (want, ended) = (out.want(), out.want());
        drop(ended);
        assert!(first.is_wanted());

        let (second_in, second_source) = source();
        let on_second = On(sink(1200).0, second.clone());
        restore
            .unbounded_send((second_source, on_second, ()))
            .unwrap();
        let hello = framed(&Frame::Packet(v4(SITE, ME, 60).0.freeze())).unwrap();
        second_in.unbounded_send(Ok(hello)).unwrap();
        assert!(packets.next().await.is_some());
        assert_eq!((first.is_wanted(), second.is_wanted()), (false, true));
        drop((want, first_in));
        assert!(!second.is_wanted(), "withdrawn there");
    }
}
