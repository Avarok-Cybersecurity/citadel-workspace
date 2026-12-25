//! UDP Packet Processor for Citadel Protocol
//!
//! This module handles the processing of UDP packets in the Citadel Protocol network.
//! It provides secure, unordered data transmission over UDP while maintaining the
//! protocol's security guarantees.
//!
//! # Features
//!
//! - Secure UDP packet processing
//! - Unordered data channel management
//! - Packet validation and authentication
//! - Channel state monitoring
//! - Automatic channel cleanup
//!
//! # Important Notes
//!
//! - Requires an established session
//! - All packets must be authenticated
//! - Handles unordered data transmission
//! - Automatically closes inactive channels
//! - Validates packet headers and payloads
//!
//! # Related Components
//!
//! - `EndpointCryptoAccessor`: Provides cryptographic operations
//! - `StateContainer`: Manages UDP channel state
//! - `SecBuffer`: Handles secure data buffering
//! - `HdpPacket`: Base packet structure

use super::includes::*;
use crate::error::NetworkError;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_processor::primary_group_packet::get_resp_target_cid_from_header;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;

/// Whether a channel datagram of this `cmd_aux` is delivered, and if so whether it is a VPN frame:
/// streaming packets always, VPN frames when this build takes them; keep-alives are not.
pub(crate) fn delivered(cmd_aux: u8) -> Option<bool> {
    let vpn = cfg!(feature = "vpn") && cmd_aux == packet_flags::cmd::aux::udp::VPN;
    (cmd_aux == packet_flags::cmd::aux::udp::STREAM || vpn).then_some(vpn)
}

/// Whether `packet`, sealed and not yet opened, is tagged VPN. Its header is the AEAD's associated
/// data, so a tag altered on the way fails to open later: reading it first is only a routing look.
pub(crate) fn tagged_vpn(packet: &[u8]) -> bool {
    let (primary, aux) = (
        packet_flags::cmd::primary::UDP,
        packet_flags::cmd::aux::udp::VPN,
    );
    matches!(packet, [p, a, ..] if *p == primary && *a == aux)
}

/// This will handle an inbound group packet
#[cfg_attr(feature = "localhost-testing", tracing::instrument(
    level = "trace",
    target = "citadel",
    skip_all,
    ret,
    err,
    fields(is_server = _session.is_server, src = crate::proto::packet_processor::header_cids(&packet).0, target = crate::proto::packet_processor::header_cids(&packet).1
    )
))]
pub fn process_udp_packet<R: Ratchet, T: PlatformOps>(
    _session: &CitadelSession<R, T>,
    packet: HdpPacket,
    hr_version: u32,
    accessor: &EndpointCryptoAccessor<R>,
    vpn: bool,
) -> Result<PrimaryProcessorResult, NetworkError> {
    let (header, payload, _, _) = packet.decompose();
    let accessor_target = accessor.get_target_cid();

    let res = accessor.borrow_hr(
        Some(hr_version),
        move |hr, state_container| -> PrimaryProcessorResult {
            if let Some((peer_cid, payload)) =
                open_datagram(hr, accessor_target, header.as_ref(), payload)
            {
                let payload = SecBuffer::from(payload);
                if vpn {
                    // A VPN frame nobody takes is dropped; the session goes on.
                    if !state_container.forward_vpn_to_unordered_channel(peer_cid, payload) {
                        log::trace!(target: "citadel", "Dropping a VPN datagram nothing takes");
                    }
                    PrimaryProcessorResult::Void
                } else if state_container.forward_data_to_unordered_channel(peer_cid, payload) {
                    log::trace!(target: "citadel", "Successfully sent data to unordered channel");
                    PrimaryProcessorResult::Void
                } else {
                    PrimaryProcessorResult::EndSession(
                        "UDP subsystem should close since the receiving channel dropped",
                    )
                }
            } else {
                log::warn!(target: "citadel", "Unable to validate UDP packet");
                PrimaryProcessorResult::Void
            }
        },
    );

    match res {
        Ok(res) => Ok(res),
        Err(err) => {
            log::warn!(target: "citadel", "Unable to borrow HR: {err:?}");
            Ok(PrimaryProcessorResult::Void)
        }
    }
}

/// Opens one datagram that arrived on the UDP channel of `channel_cid` under that channel's
/// ratchet, and names the virtual connection its payload belongs to.
///
/// The ratchet that opens it belongs to `channel_cid`, so that is the only connection it is
/// delivered to; a datagram whose header names a different endpoint is dropped.
pub(crate) fn open_datagram<R: Ratchet>(
    hr: &R,
    channel_cid: u64,
    header: &[u8],
    payload: BytesMut,
) -> Option<(u64, BytesMut)> {
    let (header, payload) = super::super::validation::aead::validate_custom(hr, &header, payload)?;
    let named = get_resp_target_cid_from_header(&header);
    if named != channel_cid {
        log::debug!(target: "citadel", "Dropping a UDP datagram for {named} that arrived on the channel of {channel_cid}");
        return None;
    }
    Some((named, payload))
}
