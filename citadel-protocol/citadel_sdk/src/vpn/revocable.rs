//! An exit's clients, each joined again as its [`Standing`] changes (docs/plans/vpn/07 §7.10). A
//! connection's VPN ends are admitted with how the account stands now; the [`ClientStream`] that
//! gives goes to [`exec`](super::exec). A client served until now that is refused has its join
//! ended and is told why with a `Close` frame. The connection stays known: each change joins it
//! again from the same ends, reading on where the ended join stopped, so what it asks next is
//! answered as it stands then. The host's own registry ([`ExitHost`](super::ExitHost)).

use super::exec::ClientStream;
use super::link::Budget;
use super::send::send_frame;
use citadel_io::time::Duration;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_vpn::{CloseReason, Frame, Packet, PacketSink, PacketSource, Standing};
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

struct Known<S, K, A> {
    /// Which admission this is: a newer one of the same CID replaces it.
    admission: u64,
    account: A,
    standing: Standing,
    /// The live join's stop: dropped, the join ends.
    _stop: Option<oneshot::Sender<()>>,
    source: Arc<Mutex<S>>,
    sink: Arc<Mutex<K>>,
}

type Join<S, K> = ClientStream<Lease<S>, SharedSink<K>>;

impl<S, K, A> Known<S, K, A> {
    /// A new join of these ends; the one before it, if any, ends unread.
    fn join(&mut self, cid: u64) -> Join<S, K> {
        let (stop, stopped) = oneshot::channel();
        self._stop = Some(stop);
        ClientStream {
            cid,
            standing: self.standing,
            source: Lease {
                source: self.source.clone(),
                stopped,
                done: false,
            },
            sink: SharedSink(self.sink.clone()),
        }
    }
}

type Table<S, K, A> = Arc<Mutex<(u64, HashMap<u64, Known<S, K, A>>)>>;

/// Every connection an exit knows, by CID, with the account the host knows it as.
pub(super) struct ExitClients<S, K, A> {
    known: Table<S, K, A>,
}

impl<S, K, A> Default for ExitClients<S, K, A> {
    fn default() -> Self {
        Self {
            known: Arc::new(Mutex::new((0, HashMap::new()))),
        }
    }
}

/// Held for as long as the admitted connection lasts: dropping it forgets that admission (and
/// ends its live join), never a newer one of the same CID.
pub struct Admitted<S, K, A> {
    known: Table<S, K, A>,
    cid: u64,
    admission: u64,
}

impl<S, K, A> Drop for Admitted<S, K, A> {
    fn drop(&mut self) {
        let mut table = lock(&self.known);
        let this = |known: &Known<S, K, A>| known.admission == self.admission;
        if table.1.get(&self.cid).is_some_and(this) {
            drop(table.1.remove(&self.cid));
        }
    }
}

/// How long a client may take to be told why its stream ended; the stream has ended already.
const TOLD_WITHIN: Duration = Duration::from_secs(2);

impl<S: PacketSource, K: PacketSink + Budget, A: Clone> ExitClients<S, K, A> {
    /// Admits connection `cid` of `account`: its first join, and what keeps it known. A later
    /// admission of the same CID replaces it. Joins go to `joins` in the order they are made.
    pub(super) fn admit(
        &self,
        cid: u64,
        account: A,
        standing: Standing,
        (source, sink): (S, K),
        joins: impl FnOnce(Join<S, K>),
    ) -> Admitted<S, K, A> {
        let mut table = lock(&self.known);
        table.0 += 1;
        let admission = table.0;
        let mut known = Known {
            admission,
            account,
            standing,
            _stop: None,
            source: Arc::new(Mutex::new(source)),
            sink: Arc::new(Mutex::new(sink)),
        };
        joins(known.join(cid));
        let _ = table.1.insert(cid, known);
        Admitted {
            known: self.known.clone(),
            cid,
            admission,
        }
    }

    /// Every connection known, with its account and how it stands.
    pub(super) fn known(&self) -> Vec<(u64, A, Standing)> {
        lock(&self.known)
            .1
            .iter()
            .map(|(cid, known)| (*cid, known.account.clone(), known.standing))
            .collect()
    }

    /// Connection `cid` stands so from now on: it joins anew, unless it is unknown or stood so
    /// already. One served until now is told why it is not, its stream having ended.
    pub(super) async fn change(
        &self,
        cid: u64,
        standing: Standing,
        joins: impl FnOnce(Join<S, K>),
    ) {
        let told = {
            let mut table = lock(&self.known);
            let changed = table.1.get_mut(&cid).filter(|k| k.standing != standing);
            let Some(known) = changed else { return };
            let was_served = known.standing == Standing::Served;
            known.standing = standing;
            joins(known.join(cid));
            let reason = standing.close().filter(|_| was_served);
            reason.map(|reason| (known.sink.clone(), reason))
        };
        if let Some((sink, reason)) = told {
            tell(cid, sink, reason).await;
        }
    }

    /// Joins every connection anew, for an exit that starts.
    #[cfg(not(target_family = "wasm"))]
    pub(super) fn rejoin(&self, joins: impl Fn(Join<S, K>)) {
        let mut table = lock(&self.known);
        table.1.iter_mut().for_each(|(cid, k)| joins(k.join(*cid)));
    }

    /// Ends every join at once and tells each client served that the exit is no longer offered.
    pub(super) async fn no_longer_offered(&self) {
        let served: Vec<_> = {
            let mut table = lock(&self.known);
            let all = table.1.iter_mut();
            all.filter_map(|(cid, known)| {
                known._stop = None;
                (known.standing == Standing::Served).then(|| (*cid, known.sink.clone()))
            })
            .collect()
        };
        let told = served
            .into_iter()
            .map(|(cid, sink)| tell(cid, sink, CloseReason::NoLongerOffered));
        let _ = futures::future::join_all(told).await;
    }
}

/// Tells client `cid` why its stream ended, unless its connection takes too long to take it.
async fn tell<K: PacketSink + Budget>(cid: u64, sink: Arc<Mutex<K>>, reason: CloseReason) {
    let (mut sink, frame) = (SharedSink(sink), Frame::Close(reason));
    let told = citadel_io::time::timeout(TOLD_WITHIN, send_frame(&mut sink, &frame)).await;
    if !matches!(told, Ok(Ok(()))) {
        log::debug!(target: "citadel", "vpn exit: {cid} was not told {reason:?}: {told:?}");
    }
}
