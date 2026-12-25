//! An exit's clients, each revocable (docs/plans/vpn/07 §7.10). The host admits a connection's
//! VPN ends with whether the account may use VPN now; the [`ClientStream`] it gets goes to
//! [`exec`](super::exec). Ending a client tells it why with a `Close` frame and then ends its
//! source, which `exec` takes as the client leaving. Every exit host (the workspace server, a
//! member's node) revokes through this one registry.

use super::exec::ClientStream;
use super::link::Budget;
use super::send::send_frame;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_vpn::{CloseReason, Frame, Packet, PacketSink, PacketSource};
use futures::channel::oneshot;
use futures::stream::{StreamExt, TakeUntil};
use futures::Sink;
use std::collections::HashMap;
use std::io;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Context, Poll};

/// A client's source: it ends when the client is revoked.
pub type Revocable<S> = TakeUntil<S, oneshot::Receiver<()>>;

/// A client's sink, shared with the registry so a revocation can say why before it ends.
pub struct SharedSink<K>(Arc<Mutex<K>>);

impl<K> SharedSink<K> {
    fn lock(&self) -> MutexGuard<'_, K> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl<K: Budget> Budget for SharedSink<K> {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        self.lock().budget()
    }
}

impl<K: PacketSink> Sink<Packet> for SharedSink<K> {
    type Error = io::Error;
    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.lock()).poll_ready(cx)
    }
    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        Pin::new(&mut *self.lock()).start_send(item)
    }
    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.lock()).poll_flush(cx)
    }
    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.lock()).poll_close(cx)
    }
}

impl<T: Budget + ?Sized> Budget for Box<T> {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        (**self).budget()
    }
}

struct Served<K, A> {
    account: A,
    in_audience: bool,
    stop: oneshot::Sender<()>,
    sink: Arc<Mutex<K>>,
}

/// Every client an exit serves, by CID, with the account the host knows it as.
pub struct ExitClients<K, A> {
    served: Arc<Mutex<HashMap<u64, Served<K, A>>>>,
}

impl<K, A> Clone for ExitClients<K, A> {
    fn clone(&self) -> Self {
        Self {
            served: self.served.clone(),
        }
    }
}

impl<K, A> Default for ExitClients<K, A> {
    fn default() -> Self {
        Self {
            served: Arc::default(),
        }
    }
}

impl<K: PacketSink + Budget, A: Clone> ExitClients<K, A> {
    fn served(&self) -> MutexGuard<'_, HashMap<u64, Served<K, A>>> {
        self.served
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Admits client `cid` of `account`. A later admission of the same CID replaces this one.
    pub fn admit<S: PacketSource>(
        &self,
        cid: u64,
        account: A,
        in_audience: bool,
        source: S,
        sink: K,
    ) -> ClientStream<Revocable<S>, SharedSink<K>> {
        let (stop, stopped) = oneshot::channel();
        let sink = Arc::new(Mutex::new(sink));
        let entry = Served {
            account,
            in_audience,
            stop,
            sink: sink.clone(),
        };
        let _ = self.served().insert(cid, entry);
        ClientStream {
            cid,
            in_audience,
            source: source.take_until(stopped),
            sink: SharedSink(sink),
        }
    }

    /// The clients served as members of the offer's audience, with their accounts: the ones a
    /// re-check reads.
    pub fn audience(&self) -> Vec<(u64, A)> {
        self.served()
            .iter()
            .filter(|(_, s)| s.in_audience)
            .map(|(cid, s)| (*cid, s.account.clone()))
            .collect()
    }

    /// Ends client `cid`, telling it `reason`. False when it was not served.
    pub async fn end(&self, cid: u64, reason: CloseReason) -> bool {
        let Some(served) = self.served().remove(&cid) else {
            return false;
        };
        let mut sink = SharedSink(served.sink);
        if let Err(why) = send_frame(&mut sink, &Frame::Close(reason)).await {
            log::debug!(target: "citadel", "vpn exit: {cid} was not told {reason:?}: {why:?}");
        }
        let _ = served.stop.send(());
        true
    }
}
