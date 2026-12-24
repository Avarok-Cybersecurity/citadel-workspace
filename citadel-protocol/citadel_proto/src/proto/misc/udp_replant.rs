//! The client-server datagram channel follows its link across a heal.
//!
//! A channel carried by the link's own transport (its QUIC connection, or its WebTransport
//! session's datagrams) dies with that transport. A managed link heals onto a new one, and each
//! end adopts the new stream (`link::swap_cut::adopt`): there [`offer`] hands the new stream's
//! datagrams to the running channel, which [`drive`] moves onto them. The application's channel
//! is the same object before and after; what was queued while no transport carried it is dropped
//! and counted, as when the link is full.
//!
//! A channel on a punched socket is not replanted: the punch is not part of the link.

use super::platform_ops::PlatformOps;
use super::udp_internal_interface::{DatagramCitadelSocket, UdpSplittableTypes};
use super::udp_session_tasks::{listen_udp_port, udp_outbound_sender};
use crate::error::NetworkError;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::misc::datagram_backlog::DatagramBacklog;
use crate::proto::outbound_sender::{UdpQueueItem, UnboundedReceiver};
use crate::proto::session::{CitadelSession, WeakSession};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::{mpsc, oneshot};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

/// Where a session sends the datagrams of each new stream to its running C2S channel.
pub(crate) type Replants = mpsc::UnboundedSender<UdpSplittableTypes>;

/// Whether `socket` is the link's own transport, so a heal can replace it.
pub(crate) fn rides_the_link(socket: &UdpSplittableTypes) -> bool {
    #[cfg(not(target_family = "wasm"))]
    return matches!(
        socket,
        UdpSplittableTypes::Quic(_) | UdpSplittableTypes::WebTransport(_)
    );
    #[cfg(target_family = "wasm")]
    return matches!(socket, UdpSplittableTypes::WebTransport(_));
}

/// On each stream a session adopts: when its C2S channel rides the link, the new stream's own
/// datagrams go to it. The first stream finds no channel yet, and offers nothing.
pub(crate) fn offer<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let Some(replants) = inner!(session.c2s_datagram_replants).clone() else {
        return;
    };
    let quic = inner_mut!(session.primary_stream_quic_conn)
        .take()
        .and_then(|quic| T::quic_udp_channel(quic, session.local_bind_addr));
    let socket = quic.or_else(|| {
        inner_mut!(session.primary_stream_datagrams)
            .take()
            .map(UdpSplittableTypes::WebTransport)
    });
    match socket {
        Some(socket) => {
            log::trace!(target: "citadel", "The healed link carries the C2S datagram channel");
            let _ = replants.send(socket);
        }
        None => {
            log::warn!(target: "citadel", "The healed link carries no datagrams; the C2S channel waits for one that does")
        }
    }
}

/// What a C2S channel's tasks keep across the transports that carry it.
pub(crate) struct Planted<R: Ratchet, T: PlatformOps> {
    pub(crate) session: WeakSession<R, T>,
    pub(crate) accessor: EndpointCryptoAccessor<R>,
    pub(crate) outbound: UnboundedReceiver<UdpQueueItem>,
    pub(crate) dropped: Arc<AtomicU64>,
    pub(crate) backlog: Arc<DatagramBacklog>,
    pub(crate) stopper: oneshot::Receiver<()>,
    /// `None`: the channel ends with its first transport, as a punched or peer channel does.
    pub(crate) replants: Option<mpsc::UnboundedReceiver<UdpSplittableTypes>>,
}

/// Runs the channel on `socket`, sending to `addr`, then on each transport a heal hands it, until it is stopped,
/// the application drops it, or (with no replants) its transport ends.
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
        backlog,
        mut stopper,
        mut replants,
    } = planted;
    loop {
        let session = CitadelSession::upgrade_weak(&session)
            .ok_or_else(|| citadel_io::error!(citadel_io::ErrorCode::UdpHdpSessionGone))?;
        let local = socket
            .local_addr()
            .map_err(|err| NetworkError::generic(err.to_string()))?;
        let (writer, reader) = socket.into_split();
        let ip = addr.receive_address.ip();
        let listener = listen_udp_port(session, ip, local.port(), reader, accessor.clone());
        let (d, b) = (dropped.clone(), backlog.clone());
        let sender = udp_outbound_sender(&mut outbound, addr, writer, accessor.clone(), d, b);
        let replanted = citadel_io::tokio::select! {
            res = listener => res.map(|()| None),
            res = sender => res.map(|()| None),
            _ = &mut stopper => return Ok(()),
            Some(next) = next_replant(&mut replants) => Ok(Some(next)),
        };
        let Some(waiting) = replants.as_mut() else {
            return replanted.map(|_| ());
        };
        let next = match replanted {
            Ok(Some(next)) => next,
            // The transport ended: wait for the heal, dropping (and counting) what is sent meanwhile.
            Ok(None) | Err(_) => {
                let next = wait(waiting, &mut outbound, &mut stopper, &dropped, &backlog).await;
                match next {
                    Some(next) => next,
                    None => return Ok(()),
                }
            }
        };
        addr = next.peer_addr();
        socket = next;
    }
}

async fn next_replant(
    replants: &mut Option<mpsc::UnboundedReceiver<UdpSplittableTypes>>,
) -> Option<UdpSplittableTypes> {
    match replants {
        Some(replants) => replants.recv().await,
        None => std::future::pending().await,
    }
}

/// The next transport, or `None` once the channel is stopped or dropped.
async fn wait(
    replants: &mut mpsc::UnboundedReceiver<UdpSplittableTypes>,
    outbound: &mut UnboundedReceiver<UdpQueueItem>,
    stopper: &mut oneshot::Receiver<()>,
    dropped: &AtomicU64,
    backlog: &DatagramBacklog,
) -> Option<UdpSplittableTypes> {
    loop {
        citadel_io::tokio::select! {
            next = replants.recv() => return next,
            _ = &mut *stopper => return None,
            item = outbound.recv() => {
                item?;
                dropped.fetch_add(1, Ordering::Relaxed);
                backlog.done(1);
            }
        }
    }
}
