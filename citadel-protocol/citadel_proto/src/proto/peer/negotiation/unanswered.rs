//! A key exchange ends when the stage it waits for does not come.
//!
//! The initiator sends its first stage and holds the exchange until the responder's stage
//! arrives; the responder answers and holds its own until the initiator's last stage. A peer
//! that never sends that stage (an older end drops a first stage for a pair it holds a link
//! with) would leave the exchange in place for the session's life: every later dial of the pair
//! reads it as an exchange in progress. So each wait has a limit, counted from the stage this
//! side sent. At the limit the exchange is taken out, the dial or accept it belongs to ends,
//! that one's waiter is told, and so is the peer where the server allows (`ended_exchange`).

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::{NodeResult, PeerEvent};
use crate::proto::peer::negotiation::ended_exchange;
use crate::proto::peer::peer_layer::{PeerConnectionType, PeerSignal};
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use std::time::Duration;

/// How long an exchange waits for the peer's next stage. The peer sends it after its own key
/// work, one store write and one round trip through the server; no person and no path attempt
/// comes before it.
pub(crate) const ANSWERED_WITHIN: Duration = citadel_types::proto::timing::P2P_STAGE_TIMEOUT;

/// What the session holds for the pair when the limit is reached.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Held {
    /// That exchange still waits for the peer's next stage.
    pub awaits_answer: bool,
    /// The connection id that exchange carries.
    pub exchange: Ticket,
}

/// Whether the exchange `sent` is still the one in the slot, unanswered, with no link for the
/// pair. A newer exchange, an answered one and a linked pair are left alone.
pub(crate) fn is_unanswered(held: Option<Held>, linked: bool, sent: Ticket) -> bool {
    !linked && held.is_some_and(|held| held.awaits_answer && held.exchange == sent)
}

/// Whether a stage that echoes `echoed` answers some other exchange than the one in the slot.
/// That one ended; the exchange in the slot is not the stage's to finish or to end.
pub(crate) fn answers_another(held: Option<Ticket>, echoed: Ticket) -> bool {
    held.is_some_and(|held| held != echoed)
}

/// What the dial's waiter is told.
pub(crate) fn unanswered_error(peer_cid: u64) -> String {
    format!(
        "Peer {peer_cid} did not answer the key exchange within {}s",
        ANSWERED_WITHIN.as_secs()
    )
}

/// Ends the exchange `started` with `peer_cid`, which belongs to the dial or accept on `dial`,
/// if it is still unanswered [`ANSWERED_WITHIN`] from now. Called when this side sent its stage.
pub(crate) fn watch<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    started: Ticket,
    dial: Ticket,
) {
    let session = session.as_weak();
    spawn!(async move {
        citadel_io::time::sleep(ANSWERED_WITHIN).await;
        if let Some(session) = CitadelSession::upgrade_weak(&session) {
            end_if_unanswered(&session, peer_cid, started, dial);
        }
    });
}

fn end_if_unanswered<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    started: Ticket,
    dial: Ticket,
) {
    let Some(session_cid) = session.session_cid.get() else {
        return;
    };
    let (waited_behind, peer_is_told) = {
        let mut state_container = inner_mut_state!(session.state_container);
        let held = state_container
            .peer_kem_states
            .get(&peer_cid)
            .map(|kem| Held {
                awaits_answer: kem.constructor.is_some(),
                exchange: kem.p2p_connection_id,
            });
        let linked = state_container.has_live_peer_connection(peer_cid);
        if !is_unanswered(held, linked, started) {
            return;
        }
        let ended = state_container.peer_kem_states.remove(&peer_cid);
        let dialled = state_container
            .outgoing_peer_connect_attempts
            .get(&peer_cid)
            .is_some_and(|attempt| attempt.ticket == dial);
        if dialled {
            let _ = state_container
                .outgoing_peer_connect_attempts
                .remove(&peer_cid);
        }
        (
            ended.and_then(|kem| kem.set_aside_dial),
            ended_exchange::is_refused_through(state_container.adjacent_protocol_version),
        )
    };
    if peer_is_told {
        let refusal = ended_exchange::refusal(
            session_cid,
            peer_cid,
            dial,
            ended_exchange::ended_at_the_limit(session_cid, ANSWERED_WITHIN.as_secs()),
        );
        if let Err(err) = ended_exchange::send_through_server(session, refusal, dial) {
            log::warn!(target: "citadel", "{session_cid}: {peer_cid} could not be told its exchange ended: {err:?}");
        }
    }
    if let Some(dial) = waited_behind {
        if let Err(err) = crate::proto::peer::negotiation::set_aside::decline(session, dial) {
            log::warn!(target: "citadel", "{session_cid}: the dial that waited behind the exchange with {peer_cid} could not be declined: {err:?}");
        }
    }
    let error = unanswered_error(peer_cid);
    log::warn!(target: "citadel", "{session_cid}: {error}; the exchange ends");
    let told = session.send_to_kernel(NodeResult::PeerEvent(PeerEvent {
        event: PeerSignal::SignalError {
            ticket: dial,
            error,
            peer_connection_type: PeerConnectionType::LocalGroupPeer {
                session_cid,
                peer_cid,
            },
        },
        ticket: dial,
        session_cid,
    }));
    if let Err(err) = told {
        log::warn!(target: "citadel", "{session_cid}: the dial of {peer_cid} could not be told its exchange ended: {err:?}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn held(awaits_answer: bool, exchange: u128) -> Option<Held> {
        Some(Held {
            awaits_answer,
            exchange: Ticket(exchange),
        })
    }

    #[test]
    fn an_exchange_with_no_answer_is_unanswered() {
        assert!(is_unanswered(held(true, 7), false, Ticket(7)));
    }

    #[test]
    fn a_newer_exchange_in_the_slot_is_left_alone() {
        assert!(!is_unanswered(held(true, 8), false, Ticket(7)));
    }

    #[test]
    fn an_answered_exchange_is_left_alone() {
        assert!(!is_unanswered(held(false, 7), false, Ticket(7)));
    }

    #[test]
    fn a_linked_pair_is_left_alone() {
        assert!(!is_unanswered(held(true, 7), true, Ticket(7)));
    }

    /// Nothing is in the slot before a dial is accepted, so the time a person takes to accept
    /// is no part of the limit.
    #[test]
    fn an_empty_slot_is_left_alone() {
        assert!(!is_unanswered(None, false, Ticket(7)));
    }

    #[test]
    fn a_stage_that_echoes_the_exchange_in_the_slot_answers_it() {
        assert!(!answers_another(Some(Ticket(7)), Ticket(7)));
    }

    #[test]
    fn a_stage_that_echoes_an_ended_exchange_answers_another() {
        assert!(answers_another(Some(Ticket(8)), Ticket(7)));
    }

    #[test]
    fn a_stage_for_an_empty_slot_answers_no_other() {
        assert!(!answers_another(None, Ticket(7)));
    }
}
