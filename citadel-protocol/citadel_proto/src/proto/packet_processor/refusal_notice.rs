//! The notice a refusing end sends the sending end before closing (`refusal`): one group packet
//! (`INTEGRITY_REFUSAL`) whose body is the [`IntegrityFailure`], sealed under the refusing end's
//! latest key, like any packet it sends.
//!
//! The sending end reports the connection's end with that failure: C2S as
//! `CloseReason::Peer(Some(DisconnectReason::Integrity))`, P2P as `DisconnectReason::Integrity`
//! (recorded against the connection, the way a lane's `Closing` is, so whichever report of its
//! end comes first carries it). The notice is not version-gated: a node before it takes the
//! packet for a group packet with an unknown auxiliary command and drops it, so it sees only the
//! close it saw before. `PeerSignal::Disconnect` never carries the failure, so an older server
//! or peer still decodes the signal that follows.

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet::{packet_flags, HdpHeader};
use crate::proto::packet_processor::primary_group_packet::{
    get_resp_target_cid_from_header, ordered_channel_cid,
};
use crate::proto::packet_processor::PrimaryProcessorResult;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::StateContainer;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use citadel_link::{CloseReason, DisconnectReason, IntegrityFailure};
use citadel_user::serialization::SyncIO;
use zerocopy::{I64, U128, U32, U64};

/// The notice telling the sender of the refused packet `refused` why it was refused. `None` when
/// the connection holds no key to seal it with.
pub(crate) fn craft<R: Ratchet>(
    state_container: &StateContainer<R>,
    proxy_cid_info: Option<(u64, u64)>,
    refused: &HdpHeader,
    failure: IntegrityFailure,
    timestamp: i64,
) -> Option<BytesMut> {
    let ratchet = inner_state!(state_container)
        .get_endpoint_container(ordered_channel_cid(proxy_cid_info))
        .ok()?
        .ratchet_manager
        .get_ratchet(None)?;
    let security_level = refused.security_level.into();
    let header = HdpHeader {
        protocol_version: (*crate::constants::PROTOCOL_VERSION).into(),
        cmd_primary: packet_flags::cmd::primary::GROUP_PACKET,
        cmd_aux: packet_flags::cmd::aux::group::INTEGRITY_REFUSAL,
        algorithm: 0,
        security_level: refused.security_level,
        context_info: U128::new(0),
        group: U64::new(0),
        wave_id: U32::new(0),
        session_cid: U64::new(ratchet.get_cid()),
        entropy_bank_version: U32::new(ratchet.version()),
        timestamp: I64::new(timestamp),
        target_cid: U64::new(get_resp_target_cid_from_header(refused)),
    };
    let body = failure.serialize_to_vector().ok()?;
    let mut packet = crate::proto::packet::packet_sizes::sealed_packet_buffer(
        &ratchet,
        security_level,
        body.len(),
    );
    header.inscribe_into(&mut packet);
    packet.extend_from_slice(&body);
    let sealed = ratchet.protect_message_packet(
        Some(security_level),
        crate::constants::HDP_HEADER_BYTE_LEN,
        &mut packet,
    );
    if let Err(err) = sealed {
        log::error!(target: "citadel", "Unable to seal the refusal notice for {failure:?}: {err:?}");
        return None;
    }
    Some(packet)
}

/// Acts on a notice, already authenticated, that the peer `proxy_cid_info` names (`None`: the
/// server, over C2S) refused a packet of this end's and is closing.
pub(crate) fn on_notice<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    state_container: &StateContainer<R>,
    proxy_cid_info: Option<(u64, u64)>,
    body: &[u8],
) -> PrimaryProcessorResult {
    let Ok(failure) = IntegrityFailure::deserialize_from_vector(body) else {
        log::error!(target: "citadel", "An unreadable refusal notice from {}; the close that follows has no reason", ordered_channel_cid(proxy_cid_info));
        return PrimaryProcessorResult::Void;
    };
    let reason = DisconnectReason::Integrity(failure);
    match proxy_cid_info {
        None => {
            log::error!(target: "citadel", "The other end of the C2S stream refused one of this end's packets and is closing: {failure:?}");
            session.send_session_dc_signal(
                None,
                false,
                format!("The other end refused a packet of this end's: {failure:?}"),
                Some(CloseReason::Peer(Some(reason))),
            );
            PrimaryProcessorResult::EndSession("the other end refused a packet of this end's")
        }
        Some((peer_cid, _)) => {
            log::error!(target: "citadel", "Peer {peer_cid} refused one of this end's packets and is closing the connection: {failure:?}");
            match inner_state!(state_container).peer_closing_of(peer_cid, None) {
                Some(closing) => closing.record(reason),
                None => {
                    log::warn!(target: "citadel", "No connection with {peer_cid} to record its refusal against")
                }
            }
            PrimaryProcessorResult::Void
        }
    }
}
