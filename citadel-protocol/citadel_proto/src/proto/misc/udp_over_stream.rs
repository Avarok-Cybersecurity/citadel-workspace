//! Channel datagrams the other end carried on the reliable stream (`udp_internal_interface::
//! StreamCarried`): each frame is a sealed C2S datagram as it is, opened and delivered exactly as
//! one that arrived on a datagram transport. A frame for a channel this end no longer holds, or
//! one that fails to open, is dropped; it never ends the session the stream carries.

use crate::error::NetworkError;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet::HdpPacket;
use crate::proto::packet_processor::{udp_packet, PrimaryProcessorResult};
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;

pub(crate) fn receive<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    packet: HdpPacket,
    hr_version: u32,
) -> Result<PrimaryProcessorResult, NetworkError> {
    let Some((header, _)) = packet.parse() else {
        return Ok(PrimaryProcessorResult::Void);
    };
    // Only the C2S channel is carried this way, and only what a datagram transport delivers.
    let Some(vpn) = udp_packet::delivered(header.cmd_aux) else {
        return Ok(PrimaryProcessorResult::Void);
    };
    if header.target_cid.get() != 0 {
        return Ok(PrimaryProcessorResult::Void);
    }
    let accessor = EndpointCryptoAccessor::C2S(session.state_container.clone());
    match udp_packet::process_udp_packet(session, packet, hr_version, &accessor, vpn) {
        Ok(PrimaryProcessorResult::EndSession(reason)) => {
            log::trace!(target: "citadel", "Dropping a stream-carried datagram: {reason}");
            Ok(PrimaryProcessorResult::Void)
        }
        Ok(result) => Ok(result),
        Err(err) => {
            log::trace!(target: "citadel", "Dropping a stream-carried datagram: {err}");
            Ok(PrimaryProcessorResult::Void)
        }
    }
}
