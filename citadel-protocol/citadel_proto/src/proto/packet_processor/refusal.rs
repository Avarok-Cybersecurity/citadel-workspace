//! A packet refused on a reliable, ordered transport ends its connection.
//!
//! Group and file packets (`primary_group_packet`, `file_packet`) arrive only on ordered,
//! reliable streams: the C2S stream (TCP, TLS, QUIC, WebSocket, WebTransport), a P2P direct
//! stream (TCP, QUIC, the reliable WebRTC data channel) and the server relay, which forwards over
//! those. Nothing there arrives twice or out of order on its own, so a packet the anti-replay
//! window refuses, one that does not authenticate, one under a key version the receiver does not
//! hold, or a message group that already arrived, is a hole or a protocol error: the ordered
//! channel waits for its group id (a message's, or the one a file header steps over), and every
//! message after it waits behind it for good. Dropping it hung the conversation in silence.
//!
//! So the connection ends at once, with a typed reason ([`IntegrityFailure`]) logged at error
//! level. Before it closes, the refusing end sends the sending end that reason, sealed under its
//! own send direction, which a refusal leaves intact (`refusal_notice`); one notice, flushed
//! within `FINAL_REPLY_FLUSH_GRACE`, then the close. On C2S the session ends: this end reports
//! `CloseReason::Integrity`, the sender `CloseReason::Peer(Some(DisconnectReason::Integrity))`.
//! On P2P that connection ends and both ends report `DisconnectReason::Integrity`. Continuity
//! across connections belongs to the layer above (ILM). A replay is not told apart from a late
//! genuine packet: both are fatal. Datagrams (`udp_packet`) feed no ordered channel and are
//! still dropped.

use super::refusal_notice;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet::{packet_flags, HdpHeader};
use crate::proto::packet_processor::primary_group_packet::ordered_channel_cid;
use crate::proto::packet_processor::PrimaryProcessorResult;
use crate::proto::session::{CitadelSession, FINAL_REPLY_FLUSH_GRACE};
use crate::proto::state_container::StateContainer;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use citadel_link::{CloseReason, IntegrityFailure};
use citadel_pqcrypto::ReplayRefusal;
use std::sync::atomic::Ordering;

/// What a refused packet means.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Verdict {
    /// Another copy of a P2P message that already arrived (see [`is_path_switch_duplicate`]).
    PathSwitchDuplicate,
    /// A hole, or a protocol error: the connection ends.
    End(IntegrityFailure),
}

/// The failure a validation error `err` (`validation::aead::validate_or_refusal`) names: the
/// anti-replay window's refusal carries the packet's id and the window's floor.
pub(crate) fn failure_of(err: &NetworkError) -> IntegrityFailure {
    match err.detail::<ReplayRefusal>() {
        Some(refusal) => IntegrityFailure::Replay {
            packet_id: refusal.packet_id,
            lowest_accepted: refusal.lowest_accepted,
        },
        None => IntegrityFailure::Undecryptable,
    }
}

/// Judges `failure` of the packet `header` names, from the peer `proxy_cid_info` names (`None`:
/// over C2S). `has_arrived` answers whether a message group already reached the connection's
/// ordered channel.
pub(crate) fn judge(
    failure: IntegrityFailure,
    header: &HdpHeader,
    proxy_cid_info: Option<(u64, u64)>,
    has_arrived: impl FnOnce(u64) -> bool,
) -> Verdict {
    if is_path_switch_duplicate(header, proxy_cid_info, has_arrived) {
        return Verdict::PathSwitchDuplicate;
    }
    Verdict::End(failure)
}

/// THE ONE EXCEPTION, kept apart so it can be deleted with `peer::direct_journal`.
///
/// A direct↔relay switch sends the direct route's unacknowledged messages again over the new
/// route (`DirectJournal`), and the receiver drops the copy of any it already has. Those copies
/// are sealed afresh and pass the anti-replay window; but the late ORIGINAL of a re-sent message,
/// still on the old route, may arrive after the window has moved past it, or under a key version
/// since retired. Its group already arrived, so refusing it leaves no hole: on a P2P connection,
/// which alone has a journal, a duplicate message stays a silent one. Only a message
/// (`GROUP_HEADER`) has a group the ordered channel can answer for. Over C2S nothing resends, so
/// a duplicate group is a protocol error there.
fn is_path_switch_duplicate(
    header: &HdpHeader,
    proxy_cid_info: Option<(u64, u64)>,
    has_arrived: impl FnOnce(u64) -> bool,
) -> bool {
    proxy_cid_info.is_some()
        && header.cmd_primary == packet_flags::cmd::primary::GROUP_PACKET
        && header.cmd_aux == packet_flags::cmd::aux::group::GROUP_HEADER
        && has_arrived(header.group.get())
}

/// Acts on `failure` of the packet `header` names, which `session` received from the peer
/// `proxy_cid_info` names (`None`: from the server, over C2S).
pub(crate) fn on_refused<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    state_container: &StateContainer<R>,
    proxy_cid_info: Option<(u64, u64)>,
    header: &HdpHeader,
    failure: IntegrityFailure,
) -> PrimaryProcessorResult {
    let channel = ordered_channel_cid(proxy_cid_info);
    let verdict = {
        let state_container = inner_state!(state_container);
        judge(failure, header, proxy_cid_info, |group| {
            state_container.message_has_arrived(channel, group)
        })
    };
    let kind = (header.cmd_primary, header.cmd_aux);
    let group_id = header.group.get();
    if verdict == Verdict::PathSwitchDuplicate {
        log::debug!(target: "citadel", "Ignoring a refused copy of group {group_id} from {channel}: it already arrived");
        return PrimaryProcessorResult::Void;
    }
    let timestamp = session.time_tracker.get_global_time_ns();
    match proxy_cid_info {
        None => {
            log::error!(target: "citadel", "Ending the session: packet {kind:?} of group {group_id} was refused on the ordered C2S stream: {failure:?}");
            session.send_session_dc_signal(
                None,
                false,
                format!("A packet was refused on the ordered C2S stream: {failure:?}"),
                Some(CloseReason::Integrity(failure)),
            );
            const ENDED: &str = "a packet was refused on the ordered C2S stream";
            match refusal_notice::craft(state_container, None, header, failure, timestamp) {
                Some(notice) => PrimaryProcessorResult::EndSessionAndReplyToSender(notice, ENDED),
                None => PrimaryProcessorResult::EndSession(ENDED),
            }
        }
        Some((peer_cid, _)) => {
            end_peer_connection(
                session,
                proxy_cid_info,
                peer_cid,
                header,
                failure,
                timestamp,
            );
            PrimaryProcessorResult::Void
        }
    }
}

/// Sends the peer the notice, then ends the connection with it and reports the end. Once per
/// connection: the first refusal marks it inactive, and any later one finds it so.
fn end_peer_connection<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    proxy_cid_info: Option<(u64, u64)>,
    peer_cid: u64,
    header: &HdpHeader,
    failure: IntegrityFailure,
    timestamp: i64,
) {
    let (connection_id, route) = {
        let state_container = inner_state!(session.state_container);
        let Some(vconn) = state_container.active_virtual_connections.get(&peer_cid) else {
            log::warn!(target: "citadel", "No live connection with {peer_cid} to end for {failure:?}: the refused packet belonged to one already gone");
            return;
        };
        if !vconn.is_active.swap(false, Ordering::SeqCst) {
            log::warn!(target: "citadel", "The connection with {peer_cid} is already ending; also refused: {failure:?}");
            return;
        }
        let direct = vconn
            .endpoint_container
            .as_ref()
            .and_then(|endpoint| endpoint.get_direct_p2p_primary_stream());
        let route = direct.or(session.to_primary_stream.as_ref()).cloned();
        (vconn.p2p_connection_id, route)
    };
    log::error!(target: "citadel", "Ending the P2P connection with {peer_cid}: packet {:?} of group {} was refused: {failure:?}", (header.cmd_primary, header.cmd_aux), header.group.get());
    let notice = refusal_notice::craft(
        &session.state_container,
        proxy_cid_info,
        header,
        failure,
        timestamp,
    );
    let session = session.clone();
    spawn!(async move {
        if let (Some(notice), Some(route)) = (notice, route) {
            let flushed =
                citadel_io::time::timeout(FINAL_REPLY_FLUSH_GRACE, route.send_and_flush(notice));
            if !matches!(flushed.await, Ok(Ok(()))) {
                log::warn!(target: "citadel", "The refusal notice to {peer_cid} was not flushed within {FINAL_REPLY_FLUSH_GRACE:?}; closing anyway");
            }
        }
        let unreported = inner_mut_state!(session.state_container)
            .end_virtual_connection_for_integrity(peer_cid, connection_id, failure);
        if let Some(signal) = unreported {
            crate::proto::link::p2p::disconnect_report::report_now(&session, signal);
        }
    });
}

#[cfg(test)]
#[path = "refusal_tests.rs"]
mod tests;
