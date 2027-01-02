//! A client whose path refuses VPN for a while, then carries it: it is served again on the same
//! stream.

use super::exec_records_tests::recording;
use super::exec_tests::{offer, Egress};
use super::link::Budget;
use super::mem::{framed, sink, source, unframe, v4, MemSink, ASK};
use super::{exec, ClientStream, ExecPolicy};
use citadel_io::tokio;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_types::proto::PathKind;
use citadel_vpn::{Frame, Packet, Standing};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::{Sink, StreamExt};
use std::io;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

const SITE: [u8; 4] = [93, 184, 216, 34];

/// A sink over a path that refuses while `refuses` is set, saying each time that it did.
struct Path {
    sink: MemSink,
    refuses: Arc<AtomicBool>,
    refused: UnboundedSender<()>,
}

impl Budget for Path {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        if self.refuses.load(Ordering::SeqCst) {
            let _ = self.refused.unbounded_send(());
            return Err(VpnPathRefusal::RelayNotAllowed {
                path: PathKind::ServerRelay,
            });
        }
        self.sink.budget()
    }
}

impl Sink<Packet> for Path {
    type Error = io::Error;
    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.sink).poll_ready(cx)
    }
    fn start_send(mut self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        Pin::new(&mut self.sink).start_send(item)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.sink).poll_flush(cx)
    }
    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.sink).poll_close(cx)
    }
}

async fn within<T>(rx: &mut UnboundedReceiver<T>, what: &str) -> T {
    let next = tokio::time::timeout(Duration::from_secs(5), rx.next()).await;
    next.ok().flatten().unwrap_or_else(|| panic!("{what}"))
}

/// Controls: drop the client when its answer cannot be sent and the second ask goes unanswered;
/// drop it when a response cannot be and the third does.
#[tokio::test]
async fn a_client_is_answered_again_once_its_path_carries_vpn_again() {
    let (requests, _egress_saw) = sink(usize::MAX);
    let (respond, responses) = source();
    let (join, clients) = unbounded();
    let (to_exit, exit_in) = unbounded::<Packet>();
    let (tx, mut from_exit) = unbounded::<Packet>();
    let (refused_tx, mut refused) = unbounded();
    let refuses = Arc::new(AtomicBool::new(true));
    let sink = Path {
        sink: MemSink {
            tx,
            budget: Ok(1200),
        },
        refuses: refuses.clone(),
        refused: refused_tx,
    };
    let client = ClientStream {
        cid: 7,
        standing: Standing::Served,
        source: exit_in.map(Ok),
        sink,
    };
    join.unbounded_send(client).unwrap();
    let policy = ExecPolicy {
        offer: offer(),
        block_internal: true,
        open: Default::default(),
        records_by_default: Box::pin(futures::stream::pending()),
    };
    let (recorded, _clock, _lines) = recording(0);
    let exit = tokio::spawn(exec(clients, Egress(requests, responses), policy, recorded));
    let ask = || {
        let frame = framed(&Frame::Ask(ASK)).unwrap();
        to_exit.unbounded_send(frame).unwrap()
    };

    ask();
    within(&mut refused, "the first answer was tried").await;
    refuses.store(false, Ordering::SeqCst);
    ask();
    let answer = unframe(within(&mut from_exit, "the second ask went unanswered").await);
    let Frame::Grant(grant) = answer else {
        panic!("not granted: {answer:?}");
    };

    refuses.store(true, Ordering::SeqCst);
    let me = grant.v4.unwrap().0.octets();
    respond.unbounded_send(Ok(v4(SITE, me, 100))).unwrap();
    within(&mut refused, "the response was tried").await;
    refuses.store(false, Ordering::SeqCst);
    ask();
    let again = unframe(within(&mut from_exit, "the third ask went unanswered").await);
    assert_eq!(again, Frame::Grant(grant), "the same address");
    respond.unbounded_send(Ok(v4(SITE, me, 200))).unwrap();
    let back = unframe(within(&mut from_exit, "no response came").await);
    assert_eq!(back, Frame::Packet(v4(SITE, me, 200).0.freeze()));
    exit.abort();
}
