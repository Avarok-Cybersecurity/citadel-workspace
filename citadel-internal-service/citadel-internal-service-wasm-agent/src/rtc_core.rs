//! The worker's half of the WebRTC bridge, without the JS: which requests await an answer,
//! and where each channel's events go. `rtc_bridge.rs` moves its messages to and from the
//! MessagePort; everything here is pure and tested natively.

use crate::rtc_room::DatagramRoom;
use crate::rtc_wire::{
    FromPage, ToPage, WireChannel, WireDescription, WireFailure, WireRelay, WireRoute,
};
use citadel_sdk::prelude::NoIceCandidates;
use std::collections::HashMap;
use std::io;
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::oneshot;

/// What the page answers a request with: a description for `offer`/`accept`, a route (and a relay)
/// for `route`.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Answer {
    pub description: Option<WireDescription>,
    pub route: Option<WireRoute>,
    pub relay: Option<WireRelay>,
}

/// Why a request failed: the page's words, and the failure's name when the protocol has one.
#[derive(Debug, PartialEq, Eq)]
pub struct Refusal {
    pub reason: String,
    pub failure: Option<WireFailure>,
}

impl Refusal {
    pub fn unnamed(reason: &str) -> Self {
        Self {
            reason: reason.to_string(),
            failure: None,
        }
    }
}

/// A refusal as the SDK's error: a failure the protocol names keeps its type, so the path attempt
/// reports it by name.
impl From<Refusal> for io::Error {
    fn from(refusal: Refusal) -> Self {
        match refusal.failure {
            Some(WireFailure::NoIceCandidates { deadline_ms }) => NoIceCandidates {
                deadline: Duration::from_millis(deadline_ms.into()),
            }
            .into(),
            None => io::Error::other(refusal.reason),
        }
    }
}

/// The page's answer to one request, or why it failed.
pub type Reply = Result<Answer, Refusal>;

/// How a channel's events are made, so the core need not know the SDK's event type.
pub trait ChannelEvents: Sized {
    fn closed() -> Self;
    fn error(reason: String) -> Self;
}

/// A peer's channel event receivers, taken once each when the channel is opened.
pub type Receivers<E> = HashMap<WireChannel, UnboundedReceiver<E>>;

pub struct BridgeCore<E> {
    next_id: u32,
    next_peer: u32,
    pending: HashMap<u32, oneshot::Sender<Reply>>,
    channels: HashMap<(u32, WireChannel), UnboundedSender<E>>,
    pub room: DatagramRoom,
}

impl<E: ChannelEvents> Default for BridgeCore<E> {
    fn default() -> Self {
        Self::new()
    }
}

impl<E: ChannelEvents> BridgeCore<E> {
    pub fn new() -> Self {
        Self {
            next_id: 0,
            next_peer: 0,
            pending: HashMap::new(),
            channels: HashMap::new(),
            room: DatagramRoom::default(),
        }
    }

    /// A new peer: its id, and a receiver per channel it will carry. Receivers exist from the
    /// start, so whatever the page reports before the worker opens a channel is kept.
    pub fn add_peer(&mut self, unreliable: bool) -> (u32, Receivers<E>) {
        self.next_peer = self.next_peer.wrapping_add(1);
        let peer = self.next_peer;
        let mut receivers = HashMap::new();
        let kinds: &[WireChannel] = if unreliable {
            self.room.open(peer);
            &[WireChannel::Reliable, WireChannel::Unreliable]
        } else {
            &[WireChannel::Reliable]
        };
        for &channel in kinds {
            let (tx, rx) = unbounded_channel();
            self.channels.insert((peer, channel), tx);
            receivers.insert(channel, rx);
        }
        (peer, receivers)
    }

    /// Whether `peer` was added and has since been removed: ids are handed out in order and
    /// never reused.
    fn removed(&self, peer: u32) -> bool {
        (1..=self.next_peer).contains(&peer) && !self.channels.keys().any(|(p, _)| *p == peer)
    }

    /// The peer is gone: its channels end, and later events for it are dropped.
    pub fn remove_peer(&mut self, peer: u32) {
        self.channels.retain(|(p, _), _| *p != peer);
        self.room.close(peer);
    }

    /// A request the page will answer: `make` builds it from its id.
    pub fn request(
        &mut self,
        make: impl FnOnce(u32) -> ToPage,
    ) -> (ToPage, oneshot::Receiver<Reply>) {
        self.next_id = self.next_id.wrapping_add(1);
        let id = self.next_id;
        let (tx, rx) = oneshot::channel();
        self.pending.insert(id, tx);
        (make(id), rx)
    }

    /// A channel's bytes, as the page reported them. The page closes a peer's connection when
    /// the worker lets it go, and its channels then report closing, after the worker has removed
    /// them: those echoes, and anything else for a peer this worker has removed, are dropped
    /// quietly. Only an event for a peer or channel it never opened is refused.
    pub fn deliver(&mut self, peer: u32, channel: WireChannel, event: E) -> Result<(), String> {
        let Some(tx) = self.channels.get(&(peer, channel)) else {
            if self.removed(peer) {
                return Ok(());
            }
            return Err(format!(
                "an event for peer {peer} {channel:?}, which is not open"
            ));
        };
        // A receiver already dropped means the stream over it ended; nothing to tell.
        let _ = tx.send(event);
        Ok(())
    }

    /// Everything else the page says. An answer or event for nothing this worker holds is
    /// refused, never silently taken.
    pub fn receive(&mut self, message: FromPage) -> Result<(), String> {
        match message {
            FromPage::Reply {
                id,
                error,
                failure,
                description,
                route,
                relay,
            } => {
                let tx = self
                    .pending
                    .remove(&id)
                    .ok_or_else(|| format!("a reply to request {id}, which is not pending"))?;
                let reply = match error {
                    Some(reason) => Err(Refusal { reason, failure }),
                    None => Ok(Answer {
                        description,
                        route,
                        relay,
                    }),
                };
                let _ = tx.send(reply);
                Ok(())
            }
            FromPage::Sent { peer } => self.room.let_go(peer),
            FromPage::RoundTrip { peer, millis } => {
                self.room.took(peer, Duration::from_millis(millis.into()));
                Ok(())
            }
            FromPage::Closed { peer, channel } => {
                if channel == WireChannel::Unreliable {
                    self.room.close(peer);
                }
                self.deliver(peer, channel, E::closed())
            }
            FromPage::Error {
                peer,
                channel,
                reason,
            } => self.deliver(peer, channel, E::error(reason)),
        }
    }

    /// The port to the page is gone: every waiting request fails with `reason`, every channel
    /// reports it.
    pub fn fail_all(&mut self, reason: &str) {
        for (_, tx) in self.pending.drain() {
            let _ = tx.send(Err(Refusal::unnamed(reason)));
        }
        for (_, tx) in self.channels.drain() {
            let _ = tx.send(E::error(reason.to_string()));
        }
        self.room.close_all();
    }
}

#[cfg(test)]
#[path = "rtc_core_tests.rs"]
mod tests;
