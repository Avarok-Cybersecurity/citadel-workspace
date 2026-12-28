//! The server's part in resuming a parked P2P link across a C2S session's replacement (reattach
//! v3, P2P.md §6.3). It checks only what it checks for a PeerConnect (the target is registered
//! with the sender and signed in, and the sender's posting rate) and routes each step; every step
//! is sealed under the pair's own P2P ratchet, which it cannot open, forge or move to another pair.
//!
//! - `Present` is posted to the peer like a connect request, so that only the peer's answer to
//!   this very posting is routed back, and only to the session that posted it.
//! - `Answer` goes back along that posting; an answer that resumed forges the pair's relay routes,
//!   as an accept does. The server cannot tell a genuine answer from a forged one, and need not:
//!   forging routes between two sessions that asked for each other is all it is trusted with.
//! - `Confirm` is relayed only along the routes so forged.
//!
//! Nothing is sent to a node before `P2P_RESUME_SINCE`, which could not decode the signal.

use super::super::peer_cmd_packet::{
    reply_to_sender, reply_to_sender_err, route_signal_and_register_ticket_forwards_with_lock,
    route_signal_response,
};
use super::held_resume;
use super::post_connect::forge_routes;
use super::relay_consent::unconsented_relay;
use crate::error::NetworkError;
use crate::prelude::{PeerConnectionType, PeerSignal};
use crate::proto::link::reattach::v3::answer::ResumeAnswer;
use crate::proto::link::reattach::v3::frame::decode_answer;
use crate::proto::link::reattach::v3::p2p::gate;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter;
use crate::proto::packet_processor::PrimaryProcessorResult;
use crate::proto::peer::p2p_park_slot::PEER_ABSENT;
use crate::proto::peer::p2p_resume_step::P2pResumeStep;
use crate::proto::peer::peer_layer::{Answer, Crossing};
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::session_map::DeviceTarget;
use crate::proto::state_container::relay_route::{admits_key_exchange, route_end, ForgedBy};
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::SecurityLevel;
use citadel_types::proto::timing::POSTING_TTL;

/// What the server does with one step, from the session it arrived on (`session_cid`, already
/// bound to the authenticated sender) towards `target_cid`.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn route<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_conn_type: PeerConnectionType,
    step: P2pResumeStep,
    ticket: Ticket,
    sess_ratchet: &R,
    timestamp: i64,
    security_level: SecurityLevel,
) -> Result<PrimaryProcessorResult, NetworkError> {
    let session_cid = peer_conn_type.get_original_session_cid();
    let target_cid = peer_conn_type.get_original_target_cid();
    #[cfg(feature = "localhost-testing")]
    if let P2pResumeStep::Answer(answer) = &step {
        if crate::test_hooks::p2p_resume::swallow_answer(ticket, answer) {
            return Ok(PrimaryProcessorResult::Void);
        }
    }
    let refuse = |why: &str| {
        log::warn!(target: "citadel", "Not routing a P2P resume from {session_cid} to {target_cid}: {why}");
        reply_to_sender_err(
            why,
            sess_ratchet,
            ticket,
            timestamp,
            security_level,
            target_cid,
        )
    };
    if session_cid == target_cid {
        return refuse("a session cannot resume a link with itself");
    }
    if !session
        .session_manager
        .all_signed_in_since(target_cid, gate::SINCE)
    {
        return refuse(PEER_ABSENT);
    }
    if matches!(step, P2pResumeStep::Present(_))
        && held_resume::verdict(session, target_cid) == held_resume::Verdict::Refuse
    {
        return refuse("the peer was not told to hold this link");
    }
    #[cfg(feature = "localhost-testing")]
    let relay_hook =
        crate::test_hooks::p2p_resume::before_relay((session_cid, target_cid), &step, ticket);
    #[cfg(feature = "localhost-testing")]
    for (to, ticket, signal) in relay_hook.sends {
        let sent = relay(
            session,
            DeviceTarget::AllOf(to),
            &signal,
            ticket,
            timestamp,
            security_level,
        );
        log::warn!(target: "citadel", "Test relay misrelayed a P2P resume to {to}: {sent:?}");
    }
    #[cfg(feature = "localhost-testing")]
    if relay_hook.withhold {
        return Ok(PrimaryProcessorResult::Void);
    }
    let signal = PeerSignal::P2pResume {
        peer_conn_type,
        step: step.clone(),
    };
    match step {
        P2pResumeStep::Present(_) => {
            let Some(to_primary_stream) = session.to_primary_stream.clone() else {
                return Ok(PrimaryProcessorResult::Void);
            };
            let Some(origin) = session.session_key() else {
                return Ok(PrimaryProcessorResult::Void);
            };
            let target_registration = session
                .account_manager
                .hyperlan_cid_is_registered(target_cid)
                .await
                .map_err(|err| err.into_string());
            let sess_mgr = session.session_manager.clone();
            let peer_layer = session.hypernode_peer_layer.inner.clone();
            let mut peer_layer = peer_layer.write().await;
            route_signal_and_register_ticket_forwards_with_lock(
                &mut peer_layer,
                target_registration,
                signal,
                POSTING_TTL,
                Crossing::Open,
                origin,
                target_cid,
                timestamp,
                ticket,
                &to_primary_stream,
                &sess_mgr,
                sess_ratchet,
                security_level,
            )
            .await
        }
        P2pResumeStep::Answer(answer) => {
            let resumed = matches!(decode_answer(&answer), Ok(ResumeAnswer::Resumed(_)));
            let answer = if resumed {
                Answer::Accepts
            } else {
                Answer::Refuses
            };
            route_signal_response(
                signal,
                session_cid,
                target_cid,
                timestamp,
                ticket,
                answer,
                session.clone(),
                sess_ratchet,
                |this_sess, peer_sess, _| {
                    if resumed {
                        let _ = forge_routes(
                            this_sess,
                            peer_sess,
                            session_cid,
                            target_cid,
                            ticket,
                            ForgedBy::Resume,
                        );
                    }
                },
                security_level,
            )
            .await
        }
        P2pResumeStep::Confirm(_) => {
            let route_to = {
                let routes = &inner_state!(session.state_container).active_virtual_connections;
                admits_key_exchange(routes, target_cid)
                    .then(|| route_end(routes, target_cid))
                    .flatten()
            };
            let Some(route_to) = route_to else {
                let refusal = unconsented_relay(session_cid, target_cid, ticket);
                return reply_to_sender(refusal, sess_ratchet, ticket, timestamp, security_level);
            };
            let to = DeviceTarget::One(route_to);
            match relay(session, to, &signal, ticket, timestamp, security_level) {
                Ok(()) => {
                    held_resume::settled(session, route_to);
                    Ok(PrimaryProcessorResult::Void)
                }
                Err(err) => reply_to_sender_err(
                    err,
                    sess_ratchet,
                    ticket,
                    timestamp,
                    security_level,
                    target_cid,
                ),
            }
        }
    }
}

/// Sends `signal` to `to`, sealed for each of its sessions.
fn relay<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    to: DeviceTarget,
    signal: &PeerSignal,
    ticket: Ticket,
    timestamp: i64,
    security_level: SecurityLevel,
) -> Result<(), NetworkError> {
    inner!(session.session_manager).send_signal_to_peer_direct(to, |peer_ratchet| {
        packet_crafter::peer_cmd::craft_peer_signal(
            peer_ratchet,
            signal.clone(),
            ticket,
            timestamp,
            security_level,
        )
    })
}
