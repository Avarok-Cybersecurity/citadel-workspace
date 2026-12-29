//! A WebRTC host whose direct peer connections can be cut, as a dead network path would end them.
//!
//! A test double at the I/O boundary (`RtcHost` is the port): the peer connections are the
//! production `PageRtcHost`'s. [`CuttableHost::cut`] closes every channel of each direct peer
//! connection made before it; one made after it works, as a direct path that came back would.
//! Relay-only peer connections are never cut.

use std::rc::Rc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};

use citadel_io::tokio::sync::{mpsc, Notify};
use citadel_sdk::prelude::*;
use futures::future::LocalBoxFuture;
use futures::FutureExt;

pub struct CuttableHost {
    cut: Notify,
    /// How many cuts so far. A peer connection made at an earlier count is cut.
    cuts: AtomicU64,
}

impl CuttableHost {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            cut: Notify::new(),
            cuts: AtomicU64::new(0),
        })
    }

    /// Ends every direct peer connection made so far.
    pub fn cut(&self) {
        self.cuts.fetch_add(1, Ordering::SeqCst);
        self.cut.notify_waiters();
    }

    fn is_cut(&self, made_at: u64) -> bool {
        self.cuts.load(Ordering::SeqCst) > made_at
    }
}

/// A host the client owns: its handle on the shared [`CuttableHost`].
pub struct Host(pub Arc<CuttableHost>);

impl RtcHost for Host {
    fn create_peer(&self, spec: RtcPeerSpec) -> std::io::Result<Box<dyn RtcPeer>> {
        let inner = PageRtcHost.create_peer(spec)?;
        Ok(Box::new(CuttablePeer {
            inner,
            host: self.0.clone(),
            made_at: self.0.cuts.load(Ordering::SeqCst),
        }))
    }

    fn create_relay_only_peer(&self, spec: RtcPeerSpec) -> std::io::Result<Box<dyn RtcPeer>> {
        PageRtcHost.create_relay_only_peer(spec)
    }
}

struct CuttablePeer {
    inner: Box<dyn RtcPeer>,
    host: Arc<CuttableHost>,
    made_at: u64,
}

impl RtcPeer for CuttablePeer {
    fn create_offer(&self) -> LocalBoxFuture<'_, std::io::Result<SessionDescription>> {
        self.inner.create_offer()
    }
    fn accept_offer(
        &self,
        offer: SessionDescription,
    ) -> LocalBoxFuture<'_, std::io::Result<SessionDescription>> {
        self.inner.accept_offer(offer)
    }
    fn apply_answer(&self, answer: SessionDescription) -> LocalBoxFuture<'_, std::io::Result<()>> {
        self.inner.apply_answer(answer)
    }
    fn route(&self) -> LocalBoxFuture<'_, std::io::Result<RtcRoute>> {
        self.inner.route()
    }
    fn relay(&self) -> LocalBoxFuture<'_, std::io::Result<ReportedRelay>> {
        self.inner.relay()
    }
    fn open_channel(
        &self,
        kind: RtcChannelKind,
    ) -> LocalBoxFuture<'_, std::io::Result<RtcChannel>> {
        let (host, made_at) = (self.host.clone(), self.made_at);
        let opening = self.inner.open_channel(kind);
        async move {
            let RtcChannel { sender, mut events } = opening.await?;
            let (tx, rx) = mpsc::unbounded_channel();
            let closer = sender.clone();
            let watcher = host.clone();
            wasm_bindgen_futures::spawn_local(async move {
                let cut = watcher.cut.notified();
                futures::pin_mut!(cut);
                while !watcher.is_cut(made_at) {
                    futures::select! {
                        event = events.recv().fuse() => match event {
                            Some(event) => { let _ = tx.send(event); }
                            None => return,
                        },
                        _ = (&mut cut).fuse() => cut.set(watcher.cut.notified()),
                    }
                }
                closer.close();
                let _ = tx.send(RtcChannelEvent::Closed);
            });
            Ok(RtcChannel {
                sender: Rc::new(CutSender {
                    inner: sender,
                    host,
                    made_at,
                }),
                events: rx,
            })
        }
        .boxed_local()
    }
}

/// Refuses to send once its peer connection was cut.
struct CutSender {
    inner: Rc<dyn RtcChannelSender>,
    host: Arc<CuttableHost>,
    made_at: u64,
}

impl RtcChannelSender for CutSender {
    fn send(&self, bytes: &[u8]) -> std::io::Result<()> {
        if self.host.is_cut(self.made_at) {
            return Err(std::io::Error::other("the direct path was cut"));
        }
        self.inner.send(bytes)
    }
    fn poll_ready(&self, cx: &mut Context<'_>) -> Poll<()> {
        self.inner.poll_ready(cx)
    }
    fn poll_paced_ready(&self, cx: &mut Context<'_>) -> Poll<()> {
        self.inner.poll_paced_ready(cx)
    }
    fn round_trip(&self) -> Option<std::time::Duration> {
        self.inner.round_trip()
    }
    fn backlog(&self) -> Option<(usize, usize)> {
        self.inner.backlog()
    }
    fn close(&self) {
        self.inner.close()
    }
}
