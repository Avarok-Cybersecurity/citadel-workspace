//! One bridged peer connection and its channels, as the SDK's `RtcPeer` and
//! `RtcChannelSender` (see `rtc_bridge.rs`).

use crate::rtc_bridge::{channel, PeerGuard, PeerReceivers};
use crate::rtc_wire::{
    ToPage, WireCandidate, WireChannel, WireDescription, WireRoute, WireTurnTransport,
};
use citadel_sdk::prelude::{
    IceCandidateData, ReportedRelay, RtcChannel, RtcChannelKind, RtcChannelSender, RtcPeer,
    RtcRoute, SessionDescription, TurnTransport,
};
use futures::future::LocalBoxFuture;
use futures::FutureExt;
use std::cell::{Cell, RefCell};
use std::io;
use std::rc::Rc;
use std::task::{Context, Poll};
use std::time::Duration;

pub(crate) struct PortPeer {
    guard: Rc<PeerGuard>,
    receivers: RefCell<PeerReceivers>,
}

impl PortPeer {
    pub(crate) fn new(guard: PeerGuard, receivers: PeerReceivers) -> Self {
        Self {
            guard: Rc::new(guard),
            receivers: RefCell::new(receivers),
        }
    }

    async fn described(
        &self,
        make: impl FnOnce(u32, u32) -> ToPage,
    ) -> io::Result<SessionDescription> {
        let peer = self.guard.peer;
        let answer = self.guard.ask(|id| make(id, peer)).await?;
        answer
            .description
            .map(from_wire)
            .ok_or_else(|| io::Error::other("the page answered without a session description"))
    }

    async fn open(&self, kind: RtcChannelKind) -> io::Result<RtcChannel> {
        let wire = kind_to_wire(kind);
        let events =
            self.receivers.borrow_mut().remove(&wire).ok_or_else(|| {
                io::Error::other(format!("no {kind:?} channel on this connection"))
            })?;
        let peer = self.guard.peer;
        self.guard
            .ask(|id| ToPage::Open {
                id,
                peer,
                channel: wire,
            })
            .await?;
        Ok(channel(self.guard.clone(), wire, events))
    }
}

impl RtcPeer for PortPeer {
    fn create_offer(&self) -> LocalBoxFuture<'_, io::Result<SessionDescription>> {
        self.described(|id, peer| ToPage::Offer { id, peer })
            .boxed_local()
    }

    fn accept_offer(
        &self,
        offer: SessionDescription,
    ) -> LocalBoxFuture<'_, io::Result<SessionDescription>> {
        let offer = to_wire(offer);
        self.described(move |id, peer| ToPage::Accept { id, peer, offer })
            .boxed_local()
    }

    fn apply_answer(&self, answer: SessionDescription) -> LocalBoxFuture<'_, io::Result<()>> {
        let answer = to_wire(answer);
        let peer = self.guard.peer;
        async move {
            self.guard
                .ask(|id| ToPage::Answer { id, peer, answer })
                .await
                .map(|_| ())
        }
        .boxed_local()
    }

    fn open_channel(&self, kind: RtcChannelKind) -> LocalBoxFuture<'_, io::Result<RtcChannel>> {
        self.open(kind).boxed_local()
    }

    fn route(&self) -> LocalBoxFuture<'_, io::Result<RtcRoute>> {
        let peer = self.guard.peer;
        async move {
            let ask = |id| ToPage::Route {
                id,
                peer,
                with_relay: false,
            };
            match self.guard.ask(ask).await?.route {
                Some(WireRoute::Direct) => Ok(RtcRoute::Direct),
                Some(WireRoute::Relayed) => Ok(RtcRoute::Relayed { both: false }),
                Some(WireRoute::RelayedBoth) => Ok(RtcRoute::Relayed { both: true }),
                None => Err(io::Error::other("the page answered without a route")),
            }
        }
        .boxed_local()
    }

    fn relay(&self) -> LocalBoxFuture<'_, io::Result<ReportedRelay>> {
        let peer = self.guard.peer;
        async move {
            let ask = |id| ToPage::Route {
                id,
                peer,
                with_relay: true,
            };
            let answer = self.guard.ask(ask).await?;
            let relay = answer
                .relay
                .ok_or_else(|| io::Error::other("the page names no relay for this route"))?;
            Ok(ReportedRelay {
                url: relay.url,
                transport: relay.transport.map(|t| match t {
                    WireTurnTransport::Udp => TurnTransport::Udp,
                    WireTurnTransport::Tcp => TurnTransport::Tcp,
                    WireTurnTransport::Tls => TurnTransport::Tls,
                }),
            })
        }
        .boxed_local()
    }
}

/// Sends on one bridged channel; holds the peer open while it lives.
pub(crate) struct PortChannelSender {
    guard: Rc<PeerGuard>,
    channel: WireChannel,
    closed: Cell<bool>,
}

impl PortChannelSender {
    pub(crate) fn new(guard: Rc<PeerGuard>, channel: WireChannel) -> Self {
        Self {
            guard,
            channel,
            closed: Cell::new(false),
        }
    }
}

impl RtcChannelSender for PortChannelSender {
    fn send(&self, bytes: &[u8]) -> io::Result<()> {
        if self.closed.get() {
            return Err(io::Error::new(io::ErrorKind::BrokenPipe, "channel closed"));
        }
        self.guard.send(self.channel, bytes)?;
        if self.channel == WireChannel::Unreliable {
            self.guard.room().sent(self.guard.peer);
        }
        Ok(())
    }

    fn poll_ready(&self, cx: &mut Context<'_>) -> Poll<()> {
        match self.channel {
            WireChannel::Reliable => Poll::Ready(()),
            WireChannel::Unreliable => self.guard.room().poll(self.guard.peer, cx.waker()),
        }
    }

    fn poll_paced_ready(&self, cx: &mut Context<'_>) -> Poll<()> {
        match self.channel {
            WireChannel::Reliable => Poll::Ready(()),
            WireChannel::Unreliable => {
                let mut room = self.guard.room();
                room.poll_paced(self.guard.peer, cx.waker())
            }
        }
    }

    fn round_trip(&self) -> Option<Duration> {
        self.guard.room().round_trip(self.guard.peer)
    }

    fn close(&self) {
        if !self.closed.replace(true) {
            self.guard.post(&ToPage::CloseChannel {
                peer: self.guard.peer,
                channel: self.channel,
            });
        }
    }
}

impl Drop for PortChannelSender {
    fn drop(&mut self) {
        self.close();
    }
}

fn to_wire(description: SessionDescription) -> WireDescription {
    WireDescription {
        sdp: description.sdp,
        ice_candidates: description
            .ice_candidates
            .into_iter()
            .map(|c| WireCandidate {
                candidate: c.candidate,
                sdp_mid: c.sdp_mid,
                sdp_mline_index: c.sdp_mline_index,
            })
            .collect(),
    }
}

fn from_wire(description: WireDescription) -> SessionDescription {
    SessionDescription {
        sdp: description.sdp,
        ice_candidates: description
            .ice_candidates
            .into_iter()
            .map(|c| IceCandidateData {
                candidate: c.candidate,
                sdp_mid: c.sdp_mid,
                sdp_mline_index: c.sdp_mline_index,
            })
            .collect(),
    }
}

fn kind_to_wire(kind: RtcChannelKind) -> WireChannel {
    match kind {
        RtcChannelKind::Reliable => WireChannel::Reliable,
        RtcChannelKind::Unreliable => WireChannel::Unreliable,
    }
}
