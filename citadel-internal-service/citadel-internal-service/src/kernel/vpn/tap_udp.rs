//! Where the taps meet the SDK: a UDP channel's VPN datagrams are taken as it arrives, and the
//! channel goes on to media unchanged.

use citadel_sdk::prelude::{Ratchet, UdpChannel};
use citadel_sdk::vpn::{get_vpn_packets, VpnPacketSink, VpnPacketSource};
use futures::{FutureExt, Stream, StreamExt};
use parking_lot::Mutex;
use std::pin::Pin;
use std::sync::{Arc, Weak};
use std::task::{Context, Poll};
use tokio::sync::oneshot::{self, Receiver as OneshotReceiver};

use super::other_end::OtherEnd;
use super::taps::Taps;
use super::tunnel::ports::NotTaken;
use crate::kernel::sign_in::ServerDatagrams;

/// A session's taps, shared with the tasks that wait for offered channels.
pub(crate) type VpnTaps = Arc<Mutex<Taps<VpnPair>>>;

/// A connection's VPN datagrams as the pipelines take them.
pub(crate) type VpnPair = (TappedSource<VpnPacketSource>, VpnPacketSink);

/// A connection's one source, lent to one tunnel at a time.
pub(crate) struct TappedSource<S>(Arc<Mutex<Shared<S>>>);

struct Shared<S> {
    source: Option<S>,
    /// Alive while a tunnel holds the source.
    lent: Weak<()>,
}

impl<S> Clone for TappedSource<S> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<S: Stream + Unpin> TappedSource<S> {
    pub(crate) fn new(source: S) -> Self {
        let shared = Shared {
            source: Some(source),
            lent: Weak::new(),
        };
        Self(Arc::new(Mutex::new(shared)))
    }

    /// The source, lent with all that waits in it, until what is returned is dropped.
    pub(crate) fn lend(&self) -> Result<LentSource<S>, NotTaken> {
        let mut shared = self.0.lock();
        if shared.lent.strong_count() > 0 {
            return Err(NotTaken::StillClosing);
        }
        let lease = Arc::new(());
        shared.lent = Arc::downgrade(&lease);
        Ok(LentSource {
            shared: self.0.clone(),
            _lease: lease,
        })
    }

    /// The source for a tunnel that opens now: what came for an earlier one is dropped.
    /// [`NotTaken::NotYet`] once the connection is over.
    #[cfg_attr(not(unix), allow(dead_code))]
    pub(crate) fn lend_emptied(&self) -> Result<LentSource<S>, NotTaken> {
        let lent = self.lend()?;
        let mut shared = self.0.lock();
        let source = shared.source.as_mut().ok_or(NotTaken::NotYet)?;
        while let Some(came) = source.next().now_or_never() {
            if came.is_none() {
                return Err(NotTaken::NotYet);
            }
        }
        drop(shared);
        Ok(lent)
    }

    /// The source itself, for a test that carries on it by hand.
    #[cfg(any(test, feature = "test-seams"))]
    pub(crate) fn into_source(self) -> Option<S> {
        self.0.lock().source.take()
    }
}

/// A [`TappedSource`] while one tunnel holds it.
pub struct LentSource<S> {
    shared: Arc<Mutex<Shared<S>>>,
    _lease: Arc<()>,
}

impl<S: Stream + Unpin> Stream for LentSource<S> {
    type Item = S::Item;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<S::Item>> {
        match self.shared.lock().source.as_mut() {
            Some(source) => source.poll_next_unpin(cx),
            None => Poll::Ready(None),
        }
    }
}

/// Takes `channel`'s VPN datagrams for `end`'s tap. A channel whose were taken already gives
/// none and changes nothing.
pub(crate) fn tap_channel<R: Ratchet>(taps: &VpnTaps, end: OtherEnd, channel: &mut UdpChannel<R>) {
    if let Some((source, sink)) = get_vpn_packets(channel) {
        taps.lock().put(end, (TappedSource::new(source), sink));
    }
}

/// The offer media receives in place of `offered`: the same channel, its VPN datagrams taken
/// first. A withdrawn offer stays withdrawn; an offer media dropped drops the channel, as before.
pub(crate) fn tap_offer<R: Ratchet>(
    taps: &VpnTaps,
    end: OtherEnd,
    offered: OneshotReceiver<UdpChannel<R>>,
) -> OneshotReceiver<UdpChannel<R>> {
    let (tx, rx) = oneshot::channel();
    let taps = taps.clone();
    crate::rt::spawn(async move {
        if let Ok(mut channel) = offered.await {
            tap_channel(&taps, end, &mut channel);
            let _withdrawn = tx.send(channel);
        }
    });
    rx
}

/// Takes the VPN datagrams of the session's own channel to its server. Nothing else of the agent's
/// uses that channel, so what else comes on it is let go, and it is held here for as long as it
/// lasts.
pub(crate) fn tap_server<R: Ratchet>(taps: &VpnTaps, offered: ServerDatagrams<R>) {
    let Some(offered) = offered else {
        return;
    };
    let taps = taps.clone();
    crate::rt::spawn(async move {
        if let Ok(mut channel) = offered.await {
            tap_channel(&taps, OtherEnd::Server, &mut channel);
            let (_held, mut others) = channel.split();
            while others.next().await.is_some() {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures::channel::mpsc::unbounded;

    /// Control: lend without emptying in `lend_emptied` and the second reads the first's leftovers.
    #[tokio::test]
    async fn a_later_tunnel_reads_nothing_that_came_for_an_earlier_one() {
        let (far, near) = unbounded();
        let tapped = TappedSource::new(near);
        let mut first = tapped.lend().unwrap();
        far.unbounded_send("the first's").unwrap();
        assert_eq!(first.next().await, Some("the first's"));
        for _ in 0..100 {
            far.unbounded_send("too late").unwrap();
        }
        drop(first);
        far.unbounded_send("later still").unwrap();
        let mut second = tapped.lend_emptied().unwrap();
        far.unbounded_send("the second's").unwrap();
        assert_eq!(second.next().await, Some("the second's"));
        drop((far, second));
        assert_eq!(tapped.lend_emptied().err(), Some(NotTaken::NotYet), "over");
    }

    /// Control: drop the `strong_count` check and two tunnels share the packets.
    #[test]
    fn a_source_a_tunnel_still_holds_is_lent_to_no_other() {
        let (_far, near) = unbounded::<&str>();
        let tapped = TappedSource::new(near);
        let first = tapped.lend().unwrap();
        assert_eq!(tapped.lend_emptied().err(), Some(NotTaken::StillClosing));
        drop(first);
        assert!(tapped.lend_emptied().is_ok());
    }
}
