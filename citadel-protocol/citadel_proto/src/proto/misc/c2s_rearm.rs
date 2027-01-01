//! What each heal offers a running C2S datagram channel (`udp_replant`), at every stream a
//! session adopts (`link::swap_cut::adopt`). Both ends run it; each decides only its own sending
//! carrier, and each takes a datagram from any carrier, so neither waits on the other's choice:
//!
//! - every channel first moves onto the reliable stream, when agreed, so nothing is lost while a
//!   datagram path is sought;
//! - a channel that began on the link's datagrams takes the new link's QUIC connection, or its
//!   WebTransport session's datagrams: the client once a full-size probe comes back, the server
//!   once the client's first channel datagram says it took them;
//! - a channel that began on a punch punches again.
//!
//! What is not found now is sought again at the next heal: a datagram path that returns is taken
//! back.

use super::c2s_punch;
use super::platform_ops::PlatformOps;
use super::session_datagram_probe::{echo_until_taken, probe_until_taken};
use super::udp_internal_interface::{SessionDatagrams, StreamCarried, UdpSplittableTypes};
use super::udp_replant::{Origin, Replant};
use crate::proto::session::{CitadelSession, WeakSession};
use citadel_crypt::ratchets::Ratchet;
use std::sync::atomic::Ordering;

/// At each stream a session adopts: when it runs a C2S channel that follows its link, seek the
/// channel its next carriers. One whose channel is still to come is offered them as it begins
/// (`udp_session_loader`).
pub(crate) fn offer<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let Some(replant) = inner_mut!(session.c2s_datagram_replants).adopted() else {
        return;
    };
    offer_to(session, replant);
}

/// A heal's offer to a channel that runs.
pub(crate) fn offer_to<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    replant: Replant,
) {
    let quic = inner_mut!(session.primary_stream_quic_conn)
        .take()
        .and_then(|quic| T::quic_udp_channel(quic, session.local_bind_addr));
    let datagrams = inner_mut!(session.primary_stream_datagrams).take();
    spawn!(rearm(session.as_weak(), replant, quic, datagrams));
}

async fn rearm<R: Ratchet, T: PlatformOps>(
    weak: WeakSession<R, T>,
    replant: Replant,
    quic: Option<UdpSplittableTypes>,
    datagrams: Option<SessionDatagrams>,
) {
    let send = |carrier: UdpSplittableTypes| {
        let _ = replant.carriers.send(carrier);
    };
    if let Some(stream) = stream_carrier(&weak) {
        send(stream);
    }
    match replant.origin {
        Origin::Link => {
            if let Some(quic) = quic {
                return send(quic);
            }
            let Some(datagrams) = datagrams else {
                return log::trace!(target: "citadel", "The healed link carries no datagrams");
            };
            let Some(is_server) = CitadelSession::upgrade_weak(&weak).map(|s| s.is_server) else {
                return;
            };
            let taken = match is_server {
                true => echo_until_taken(datagrams).await,
                false => probe_until_taken(datagrams).await,
            };
            if let Some(datagrams) = taken {
                send(UdpSplittableTypes::WebTransport(datagrams));
            }
        }
        Origin::Punch => {
            if let Some(punched) = c2s_punch::again(&weak).await {
                send(punched);
            }
        }
    }
}

/// The reliable stream as a carrier, when both ends agreed to it.
fn stream_carrier<R: Ratchet, T: PlatformOps>(
    weak: &WeakSession<R, T>,
) -> Option<UdpSplittableTypes> {
    let session = CitadelSession::upgrade_weak(weak)?;
    if !session.c2s_stream_carriage.load(Ordering::Relaxed) {
        return None;
    }
    let stream = session.to_primary_stream.clone()?;
    let carried = StreamCarried::new(stream, session.local_bind_addr, session.remote_peer);
    Some(UdpSplittableTypes::Stream(carried))
}
