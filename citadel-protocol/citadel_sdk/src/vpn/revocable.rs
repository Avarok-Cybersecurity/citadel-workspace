//! An exit's clients, each revocable and re-admittable (docs/plans/vpn/07 §7.10). The host admits
//! a connection's VPN ends with whether the account may use VPN now; the [`ClientStream`] it gets
//! goes to [`exec`](super::exec). Ending a client tells it why with a `Close` frame and then ends
//! that join's source, which `exec` takes as the client leaving; the connection stays known, so a
//! client that may use VPN again is joined again from the same ends, reading on where the ended
//! join stopped. Every exit host (the workspace server, a member's node) goes through this one
//! registry.

use super::exec::ClientStream;
use super::link::Budget;
use super::send::send_frame;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_vpn::{CloseReason, Frame, Packet, PacketSink, PacketSource};
use futures::channel::oneshot;
use futures::{Future, Sink, Stream, StreamExt};
use std::collections::HashMap;
use std::io;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Context, Poll};

fn lock<T: ?Sized>(shared: &Mutex<T>) -> MutexGuard<'_, T> {
    shared
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// One join's source: the connection's one source, read until this join is ended.
pub struct Lease<S> {
    source: Arc<Mutex<S>>,
    stopped: oneshot::Receiver<()>,
    done: bool,
}

impl<S: PacketSource> Stream for Lease<S> {
    type Item = io::Result<Packet>;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if self.done {
            return Poll::Ready(None);
        }
        // Ended, or replaced (its sender dropped): never read the source again.
        if Pin::new(&mut self.stopped).poll(cx).is_ready() {
            self.done = true;
            return Poll::Ready(None);
        }
        let polled = lock(&self.source).poll_next_unpin(cx);
        if let Poll::Ready(None) = polled {
            self.done = true;
        }
        polled
    }
}

/// A client's sink, shared with the registry so a revocation can say why before it ends.
pub struct SharedSink<K>(Arc<Mutex<K>>);

impl<K: Budget> Budget for SharedSink<K> {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        lock(&self.0).budget()
    }
}

impl<K: PacketSink> Sink<Packet> for SharedSink<K> {
    type Error = io::Error;
    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *lock(&self.0)).poll_ready(cx)
    }
    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        Pin::new(&mut *lock(&self.0)).start_send(item)
    }
    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *lock(&self.0)).poll_flush(cx)
    }
    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *lock(&self.0)).poll_close(cx)
    }
}

impl<T: Budget + ?Sized> Budget for Box<T> {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        (**self).budget()
    }
}

struct Served<S, K, A> {
    /// Which admission this is: a newer one of the same CID replaces it.
    admission: u64,
    account: A,
    in_audience: bool,
    /// The live join's stop; `None` once it was ended.
    stop: Option<oneshot::Sender<()>>,
    source: Arc<Mutex<S>>,
    sink: Arc<Mutex<K>>,
}

impl<S, K, A> Served<S, K, A> {
    /// A new join of these ends; the one before it, if any, ends unread.
    fn join(&mut self, cid: u64, in_audience: bool) -> ClientStream<Lease<S>, SharedSink<K>> {
        let (stop, stopped) = oneshot::channel();
        self.stop = Some(stop);
        self.in_audience = in_audience;
        ClientStream {
            cid,
            in_audience,
            source: Lease {
                source: self.source.clone(),
                stopped,
                done: false,
            },
            sink: SharedSink(self.sink.clone()),
        }
    }
}

type Table<S, K, A> = Arc<Mutex<(u64, HashMap<u64, Served<S, K, A>>)>>;

/// Every connection an exit knows, by CID, with the account the host knows it as.
pub struct ExitClients<S, K, A> {
    served: Table<S, K, A>,
}

impl<S, K, A> Clone for ExitClients<S, K, A> {
    fn clone(&self) -> Self {
        Self {
            served: self.served.clone(),
        }
    }
}

impl<S, K, A> Default for ExitClients<S, K, A> {
    fn default() -> Self {
        Self {
            served: Arc::new(Mutex::new((0, HashMap::new()))),
        }
    }
}

/// Held for as long as the admitted connection lasts: dropping it forgets that admission (and
/// ends its live join), never a newer one of the same CID.
pub struct Admitted<S, K, A> {
    served: Table<S, K, A>,
    cid: u64,
    admission: u64,
}

impl<S, K, A> Drop for Admitted<S, K, A> {
    fn drop(&mut self) {
        let mut table = lock(&self.served);
        if table
            .1
            .get(&self.cid)
            .is_some_and(|s| s.admission == self.admission)
        {
            drop(table.1.remove(&self.cid));
        }
    }
}

/// An admitted connection's first join, and what keeps it known.
pub type Admission<S, K, A> = (ClientStream<Lease<S>, SharedSink<K>>, Admitted<S, K, A>);

impl<S: PacketSource, K: PacketSink + Budget, A: Clone> ExitClients<S, K, A> {
    /// Admits connection `cid` of `account`. A later admission of the same CID replaces it.
    pub fn admit(
        &self,
        cid: u64,
        account: A,
        in_audience: bool,
        source: S,
        sink: K,
    ) -> Admission<S, K, A> {
        let mut table = lock(&self.served);
        table.0 += 1;
        let admission = table.0;
        let mut served = Served {
            admission,
            account,
            in_audience,
            stop: None,
            source: Arc::new(Mutex::new(source)),
            sink: Arc::new(Mutex::new(sink)),
        };
        let stream = served.join(cid, in_audience);
        let _ = table.1.insert(cid, served);
        let admitted = Admitted {
            served: self.served.clone(),
            cid,
            admission,
        };
        (stream, admitted)
    }

    /// The clients served as members of the offer's audience, with their accounts.
    pub fn audience(&self) -> Vec<(u64, A)> {
        self.listed(true)
    }

    /// The connections outside the audience: refused, or ended; the ones a gain joins again.
    pub fn outside(&self) -> Vec<(u64, A)> {
        self.listed(false)
    }

    fn listed(&self, in_audience: bool) -> Vec<(u64, A)> {
        lock(&self.served)
            .1
            .iter()
            .filter(|(_, s)| s.in_audience == in_audience)
            .map(|(cid, s)| (*cid, s.account.clone()))
            .collect()
    }

    /// Ends client `cid`'s join, telling it `reason`; the connection stays known, outside the
    /// audience. False when it had no live join.
    pub async fn end(&self, cid: u64, reason: CloseReason) -> bool {
        let (stop, sink) = {
            let mut served = lock(&self.served);
            let Some(served) = served.1.get_mut(&cid) else {
                return false;
            };
            let Some(stop) = served.stop.take() else {
                return false;
            };
            served.in_audience = false;
            (stop, served.sink.clone())
        };
        if let Err(why) = send_frame(&mut SharedSink(sink), &Frame::Close(reason)).await {
            log::debug!(target: "citadel", "vpn exit: {cid} was not told {reason:?}: {why:?}");
        }
        let _ = stop.send(());
        true
    }

    /// Joins connection `cid` again, in the audience, from the ends it was admitted with; its
    /// join outside the audience, if one is live, ends. `None` when it is unknown or in already.
    pub fn readmit(&self, cid: u64) -> Option<ClientStream<Lease<S>, SharedSink<K>>> {
        let mut served = lock(&self.served);
        let served = served.1.get_mut(&cid).filter(|s| !s.in_audience)?;
        Some(served.join(cid, true))
    }
}
