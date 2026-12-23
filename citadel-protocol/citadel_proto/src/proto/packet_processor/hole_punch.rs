//! Hole Punch Packet Processor for Citadel Protocol
//!
//! This module implements NAT traversal functionality through hole punching in the
//! Citadel Protocol network. It enables direct peer-to-peer connections between nodes
//! behind NATs by coordinating connection establishment.
//!
//! # Features
//!
//! - NAT traversal packet processing
//! - Secure packet validation
//! - Peer connection coordination
//! - Connection pipe management
//! - Proxy support
//!
//! # Important Notes
//!
//! - Requires valid peer CID
//! - All packets must be authenticated
//! - Manages hole puncher pipes
//! - Supports proxied connections
//! - Forwards validated packets
//!
//! # Related Components
//!
//! - `StateContainer`: Manages hole punch state
//! - `HolePuncherPipe`: Handles connection establishment
//! - `StackedRatchet`: Provides packet security
//! - `ProxyManager`: Handles proxied connections

use super::includes::*;
use crate::error::NetworkError;
use crate::inner_arg::ExpectedInnerTarget;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_processor::primary_group_packet::{
    get_orientation_safe_ratchet, get_resp_target_cid_from_header,
};
use crate::proto::state_container::StateContainerInner;
use citadel_crypt::ratchets::Ratchet;

/// The ratchet that opens a hole-punch packet: a live connection's, never an ended one's.
///
/// A punch belongs to one connection. The ratchet kept for an ended connection's in-flight
/// messages can carry the same version as the next connection's (each starts at 0 and rekeys
/// once it connects), so a matching version does not say which connection sealed a packet. A
/// late punch frame of an ended connection, opened with that ratchet while the next connection's
/// key exchange was in progress, was held for the next connection's puncher and fed to it, and
/// the two ends then punched different sockets.
pub(crate) fn live_hole_punch_ratchet<R: Ratchet>(
    hr_version: u32,
    state_container: &dyn ExpectedInnerTarget<StateContainerInner<R>>,
    proxy_cid_info: Option<(u64, u64)>,
) -> Option<R> {
    let ended = proxy_cid_info.is_some_and(|(peer_cid, _)| {
        !state_container
            .active_virtual_connections
            .contains_key(&peer_cid)
    });
    if ended {
        log::trace!(target: "citadel", "Dropping a hole-punch packet: no live connection to its sender");
        return None;
    }
    get_orientation_safe_ratchet(hr_version, state_container, proxy_cid_info)
}

/// This will handle an inbound group packet
#[cfg_attr(feature = "localhost-testing", tracing::instrument(
    level = "trace",
    target = "citadel",
    skip_all,
    ret,
    err,
    fields(is_server = session.is_server, src = crate::proto::packet_processor::header_cids(&packet).0, target = crate::proto::packet_processor::header_cids(&packet).1
    )
))]
pub fn process_hole_punch<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    packet: HdpPacket,
    hr_version: u32,
    proxy_cid_info: Option<(u64, u64)>,
) -> Result<PrimaryProcessorResult, NetworkError> {
    let (header, payload, _, _) = packet.decompose();
    let mut state_container = inner_mut_state!(session.state_container);
    let hr = return_if_none!(
        live_hole_punch_ratchet(hr_version, &state_container, proxy_cid_info),
        "Unable to get proper HR"
    );
    let header = header.as_ref();
    let (header, payload) = return_if_none!(
        super::super::validation::aead::validate_custom(&hr, &header, payload),
        "Unable to validate packet"
    );
    log::trace!(target: "citadel", "Success validating hole-punch packet");
    let peer_cid = get_resp_target_cid_from_header(&header);
    if crate::proto::peer::direct_probe_link::is_probe(header.cmd_aux) {
        crate::proto::peer::direct_probe_link::on_packet(
            &state_container,
            peer_cid,
            header.cmd_aux,
            &payload,
        );
        return Ok(PrimaryProcessorResult::Void);
    }
    match state_container.hole_puncher_pipes.get(&peer_cid) {
        Some(pipe) => {
            return_if_none!(
                pipe.send(payload.freeze()).ok(),
                "Unable to forward hole-punch packet through pipe"
            );
            log::trace!(target: "citadel", "Success forwarding hole-punch packet to hole-puncher");
        }
        None => {
            if state_container.hold_early_hole_punch_packet(peer_cid, payload.freeze()) {
                log::trace!(target: "citadel", "Holding early hole-punch packet for peer {peer_cid} (pipe not yet registered)");
            } else {
                log::trace!(target: "citadel", "Dropping hole-punch packet for peer {peer_cid}: no exchange in progress, or its early packets are at the cap");
            }
        }
    }

    Ok(PrimaryProcessorResult::Void)
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "hole_punch_tests.rs"]
mod tests;
