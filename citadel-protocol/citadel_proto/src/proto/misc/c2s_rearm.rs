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

use super::platform_ops::PlatformOps;
use super::session_datagram_probe::{echo_until_taken, proven};
use super::udp_internal_interface::{SessionDatagrams, StreamCarried, UdpSplittableTypes};
use super::udp_replant::{Origin, Replant};
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::packet_processor::preconnect_datagrams::PROBE_ECHO_LIMIT;
use crate::proto::peer::coordination::COORDINATION_WIRE;
use crate::proto::peer::hole_punch_compat_sink_stream::{
    CompatStreamKey, ReliableOrderedCompatStream,
};
use crate::proto::session::{CitadelSession, WeakSession};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;
use citadel_types::crypto::SecurityLevel;
use netbeam::sync::RelativeNodeType;
use std::sync::atomic::Ordering;

/// At each stream a session adopts: when it runs a C2S channel that follows its link, seek the
/// channel its next carriers.
pub(crate) fn offer<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let Some(replant) = inner!(session.c2s_datagram_replants).clone() else {
        return;
    };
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
                false => probe_until(datagrams).await,
            };
            if let Some(datagrams) = taken {
                send(UdpSplittableTypes::WebTransport(datagrams));
            }
        }
        Origin::Punch => {
            if let Some(punched) = repunch(&weak).await {
                send(punched);
            }
        }
    }
}

/// The client: probes until one comes back, for as long as a server answers probes after its
/// own adopt, which may come after this end's.
async fn probe_until(datagrams: SessionDatagrams) -> Option<SessionDatagrams> {
    let deadline = Instant::now() + PROBE_ECHO_LIMIT;
    while Instant::now() < deadline {
        if proven(&datagrams).await {
            return Some(datagrams);
        }
    }
    log::warn!(target: "citadel", "The healed link's datagrams did not answer a full-size probe; staying on the stream");
    None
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

/// A fresh C2S punch over the healed stream: each end runs it at its own adopt, and the
/// coordination over the stream meets them.
async fn repunch<R: Ratchet, T: PlatformOps>(
    weak: &WeakSession<R, T>,
) -> Option<UdpSplittableTypes> {
    let (stream, ratchet, stun_servers, node_type, head_start) = {
        let session = CitadelSession::upgrade_weak(weak)?;
        let ratchet = inner!(session.c2s_punch_ratchet).clone()?;
        let to_primary_stream = session.to_primary_stream.clone()?;
        let mut state_container = inner_mut_state!(session.state_container);
        let level = state_container
            .session_security_settings
            .map(|settings| settings.security_level)?;
        let crypto = state_container
            .get_virtual_connection_crypto(C2S_IDENTITY_CID)?
            .clone();
        let stream = ReliableOrderedCompatStream::new(
            to_primary_stream,
            &mut state_container,
            C2S_IDENTITY_CID,
            CompatStreamKey::Live(crypto),
            level,
        );
        let node_type = match session.is_server {
            true => RelativeNodeType::Receiver,
            false => RelativeNodeType::Initiator,
        };
        let head_start = crate::proto::link::ipv6_head_start(session.session_manager.link_mode());
        (
            stream,
            ratchet,
            session.stun_servers.clone(),
            node_type,
            head_start,
        )
    };
    let punched = T::c2s_hole_punch(
        stream,
        ratchet,
        SecurityLevel::Standard,
        C2S_IDENTITY_CID,
        stun_servers,
        node_type,
        COORDINATION_WIRE,
        head_start,
    )
    .await;
    match punched {
        Ok(Some(socket)) => Some(socket),
        Ok(None) | Err(_) => {
            log::warn!(target: "citadel", "The C2S re-punch after a heal failed; staying on the stream");
            None
        }
    }
}
