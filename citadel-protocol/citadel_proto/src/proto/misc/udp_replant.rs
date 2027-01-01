//! The client-server datagram channel follows its link across a heal.
//!
//! The application holds one channel for the session's life. Its tasks run on one carrier at a
//! time, and a heal hands them the next (`c2s_rearm`, at each stream a session adopts):
//!
//! - a channel that began on the link's own datagrams (its QUIC connection, or its WebTransport
//!   session's) moves onto the new link's, once proven;
//! - a channel that began on a punched socket moves onto a fresh punch;
//! - meanwhile, and whenever neither is to be had, it rides the reliable stream, when both ends
//!   agreed to that in the pre-connect (`udp_over_stream`); and every later heal tries again, so a
//!   datagram path that returns is taken back.
//!
//! With no carrier at all (the stream not agreed), what is sent is dropped and counted.

use super::datagram_carriage::{DatagramCarriage, DatagramCarrier};
use super::platform_ops::PlatformOps;
use super::udp_internal_interface::{
    DatagramCitadelSocket, UdpSink, UdpSplittableTypes, UdpStream,
};
use super::udp_session_tasks::{admitted, listen_udp_port, udp_outbound_sender};
use crate::error::NetworkError;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::misc::datagram_backlog::{Backlogs, SendsDatagrams};
use crate::proto::outbound_sender::{UdpQueueItem, UnboundedReceiver};
use crate::proto::session::{CitadelSession, WeakSession};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::{mpsc, oneshot};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

/// How a C2S channel began, which decides what a heal moves it onto.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Origin {
    Link,
    Punch,
}

/// Where a session sends its running C2S channel each carrier a heal finds.
#[derive(Clone)]
pub(crate) struct Replant {
    pub(crate) carriers: mpsc::UnboundedSender<UdpSplittableTypes>,
    pub(crate) origin: Origin,
}

/// A session's C2S channel as its heals see it. Both ends run the punches of a session in the order
/// its streams were adopted, each punch paired with the other end's, so a stream adopted before
/// this end has its channel is counted, and answered once it has.
#[derive(Default)]
pub(crate) struct Replants {
    running: Option<Replant>,
    /// The session's first stream is the one the pre-connect runs on: no heal made it.
    began: bool,
    missed: u32,
}

impl Replants {
    /// At each stream the session adopts: where the next carrier goes.
    pub(crate) fn adopted(&mut self) -> Option<Replant> {
        let healed = std::mem::replace(&mut self.began, true);
        if self.running.is_none() && healed {
            self.missed += 1;
        }
        self.running.clone()
    }

    /// The channel runs. How often it is to be offered a carrier now: once for each punch the
    /// other end began meanwhile; of the links adopted, only the last is still there.
    pub(crate) fn runs(&mut self, replant: Replant) -> u32 {
        let missed = std::mem::take(&mut self.missed);
        let offers = match replant.origin {
            Origin::Punch => missed,
            Origin::Link => missed.min(1),
        };
        self.running = Some(replant);
        offers
    }
}

/// How `socket` began a C2S channel; `None` for a transport no C2S channel starts on.
pub(crate) fn origin_of(socket: &UdpSplittableTypes) -> Option<Origin> {
    match carrier_of(socket) {
        DatagramCarrier::Link => Some(Origin::Link),
        DatagramCarrier::Punched => Some(Origin::Punch),
        DatagramCarrier::Stream | DatagramCarrier::OurRelay | DatagramCarrier::Nothing => None,
    }
}

pub(crate) fn carrier_of(socket: &UdpSplittableTypes) -> DatagramCarrier {
    match socket {
        #[cfg(not(target_family = "wasm"))]
        UdpSplittableTypes::Quic(_) => DatagramCarrier::Link,
        #[cfg(not(target_family = "wasm"))]
        UdpSplittableTypes::Raw(_) => DatagramCarrier::Punched,
        UdpSplittableTypes::WebTransport(_) => DatagramCarrier::Link,
        #[cfg(not(target_family = "wasm"))]
        UdpSplittableTypes::Pair(_) => DatagramCarrier::OurRelay,
        // A route through a volunteer: its path's class gates decide (`P2pPathCell::vpn_refusal`).
        #[cfg(not(target_family = "wasm"))]
        UdpSplittableTypes::Volunteer(_) => DatagramCarrier::Link,
        UdpSplittableTypes::WebRtc(_) => DatagramCarrier::Punched,
        UdpSplittableTypes::Stream(_) => DatagramCarrier::Stream,
    }
}

/// What a C2S channel's tasks keep across the carriers that carry it.
pub(crate) struct Planted<R: Ratchet, T: PlatformOps> {
    pub(crate) session: WeakSession<R, T>,
    pub(crate) accessor: EndpointCryptoAccessor<R>,
    pub(crate) outbound: UnboundedReceiver<UdpQueueItem>,
    pub(crate) dropped: Arc<AtomicU64>,
    pub(crate) backlogs: Arc<Backlogs>,
    pub(crate) carriage: Arc<DatagramCarriage>,
    pub(crate) stopper: oneshot::Receiver<()>,
    /// `None`: the channel ends with its first transport, as a peer channel does.
    pub(crate) carriers: Option<mpsc::UnboundedReceiver<UdpSplittableTypes>>,
}

/// Runs the channel on `socket`, sending to `addr`, then on each carrier a heal hands it, until it is stopped, the
/// application drops it, or (with no carriers) its transport ends.
pub(crate) async fn drive<R: Ratchet, T: PlatformOps>(
    planted: Planted<R, T>,
    mut socket: UdpSplittableTypes,
    mut addr: TargettedSocketAddr,
) -> Result<(), NetworkError> {
    let Planted {
        session,
        accessor,
        mut outbound,
        dropped,
        backlogs,
        carriage,
        mut stopper,
        mut carriers,
    } = planted;
    // Over only with the channel: one that waits for its next carrier will send again.
    let _sends = SendsDatagrams(backlogs.clone());
    loop {
        let session = CitadelSession::upgrade_weak(&session)
            .ok_or_else(|| citadel_io::error!(citadel_io::ErrorCode::UdpHdpSessionGone))?;
        let local = socket
            .local_addr()
            .map_err(|err| NetworkError::generic(err.to_string()))?;
        let (writer, reader) = split_admitted(socket, &carriage);
        let ip = addr.receive_address.ip();
        let listener = listen_udp_port(session, ip, local.port(), reader, accessor.clone());
        let (d, b) = (dropped.clone(), backlogs.clone());
        let sender = udp_outbound_sender(&mut outbound, addr, writer, accessor.clone(), d, b);
        let moved = citadel_io::tokio::select! {
            res = listener => res.map(|()| None),
            res = sender => res.map(|()| None),
            _ = &mut stopper => return Ok(()),
            Some(next) = next_carrier(&mut carriers) => Ok(Some(next)),
        };
        let Some(waiting) = carriers.as_mut() else {
            return moved.map(|_| ());
        };
        let next = match moved {
            Ok(Some(next)) => next,
            // The carrier ended: wait for the next, dropping (and counting) what is sent meanwhile.
            Ok(None) | Err(_) => {
                carriage.lost();
                match wait(waiting, &mut outbound, &mut stopper, &dropped, &backlogs).await {
                    Some(next) => next,
                    None => return Ok(()),
                }
            }
        };
        let max = next.max_datagram_len()?;
        carriage.moved(carrier_of(&next), max);
        log::trace!(target: "citadel", "The C2S datagram channel moves onto {:?}", carriage.carrier());
        addr = next.peer_addr();
        socket = next;
    }
}

/// `socket`'s two halves as the channel's tasks take them: what arrives passes the receipt-side
/// gate first (`udp_session_tasks::admitted`).
pub(crate) fn split_admitted(
    socket: UdpSplittableTypes,
    carriage: &Arc<DatagramCarriage>,
) -> (impl UdpSink, impl UdpStream) {
    let (writer, reader) = socket.into_split();
    (writer, admitted(reader, carriage.clone()))
}

async fn next_carrier(
    carriers: &mut Option<mpsc::UnboundedReceiver<UdpSplittableTypes>>,
) -> Option<UdpSplittableTypes> {
    match carriers {
        Some(carriers) => carriers.recv().await,
        None => std::future::pending().await,
    }
}

/// The next carrier, or `None` once the channel is stopped or dropped.
async fn wait(
    carriers: &mut mpsc::UnboundedReceiver<UdpSplittableTypes>,
    outbound: &mut UnboundedReceiver<UdpQueueItem>,
    stopper: &mut oneshot::Receiver<()>,
    dropped: &AtomicU64,
    backlogs: &Backlogs,
) -> Option<UdpSplittableTypes> {
    loop {
        citadel_io::tokio::select! {
            next = carriers.recv() => return next,
            _ = &mut *stopper => return None,
            item = outbound.recv() => {
                let lane = item?.lane;
                dropped.fetch_add(1, Ordering::Relaxed);
                backlogs.of(lane).done(1);
            }
        }
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "udp_replant_tests.rs"]
mod tests;
