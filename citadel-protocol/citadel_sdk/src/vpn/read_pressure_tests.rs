//! 04 §4.8: the device is read only as fast as the link takes datagrams. While the link has no
//! room, `read` takes nothing more off the device, so its own queue backs up and TCP inside slows
//! down; when room returns, it reads again.

use super::link::{Budget, Room};
use super::mem::{sink, source, v4, wishes, MemSink, Source};
use super::read;
use citadel_io::tokio;
use citadel_io::tokio::sync::watch;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_vpn::{Grant, Packet, Records, VPN_MTU};
use futures::future::BoxFuture;
use futures::{Sink, Stream, StreamExt};
use std::io;
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

const ME: [u8; 4] = [10, 77, 0, 2];
const SITE: [u8; 4] = [93, 184, 216, 34];
/// Test bound: long enough for a read that ignored the link to have taken a packet.
const SETTLE: Duration = Duration::from_millis(200);

fn grant() -> Grant {
    Grant {
        v4: Some(("10.77.0.2".parse().unwrap(), 16)),
        v6: None,
        resolvers: vec![],
        routes: vec![],
        mtu: VPN_MTU,
        round: 0,
        records: Records::Counts,
    }
}

/// The device's packets, counting each one taken.
struct Counted(Source, Arc<AtomicUsize>);

impl Stream for Counted {
    type Item = io::Result<Packet>;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let next = self.0.poll_next_unpin(cx);
        if let Poll::Ready(Some(_)) = next {
            let _before = self.1.fetch_add(1, Ordering::SeqCst);
        }
        next
    }
}

/// A link whose room the test opens and closes.
struct Gated(MemSink, watch::Receiver<bool>);

impl Room for Gated {
    fn room(&self) -> BoxFuture<'static, ()> {
        let mut open = self.1.clone();
        Box::pin(async move {
            let _gone = open.wait_for(|open| *open).await;
        })
    }
}

impl Budget for Gated {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        self.0.budget()
    }
}

impl Sink<Packet> for Gated {
    type Error = io::Error;
    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.0).poll_ready(cx)
    }
    fn start_send(mut self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        Pin::new(&mut self.0).start_send(item)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.0).poll_flush(cx)
    }
    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.0).poll_close(cx)
    }
}

#[tokio::test]
async fn read_takes_nothing_off_the_device_while_the_link_has_no_room() {
    let (os_in, os_source) = source();
    let taken = Arc::new(AtomicUsize::new(0));
    let (os_sink, _to_os) = sink(usize::MAX);
    let (_from_exit_tx, from_exit) = source();
    let (to_exit, mut sent) = sink(1200);
    let (room, room_rx) = watch::channel(false);
    let device = (Counted(os_source, taken.clone()), os_sink);
    let _run = tokio::spawn(read(
        device,
        (from_exit, Gated(to_exit, room_rx)),
        wishes(),
        grant(),
    ));
    for _ in 0..3 {
        os_in.unbounded_send(Ok(v4(ME, SITE, 100))).unwrap();
    }
    tokio::time::sleep(SETTLE).await;
    assert_eq!(
        taken.load(Ordering::SeqCst),
        0,
        "read took a packet the link had no room for"
    );
    assert!(sent.try_recv().is_err(), "nothing was sent");

    room.send(true).unwrap();
    for _ in 0..3 {
        let _packet = tokio::time::timeout(SETTLE, sent.next())
            .await
            .expect("read again once the link had room")
            .unwrap();
    }
    assert_eq!(taken.load(Ordering::SeqCst), 3);
}
