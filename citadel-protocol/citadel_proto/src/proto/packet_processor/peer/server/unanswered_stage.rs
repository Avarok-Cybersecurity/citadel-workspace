//! A server ends a key exchange whose next stage it never relays.
//!
//! Each end holds an exchange until the peer's next stage comes. Ends from before 0.12.19 hold it
//! without a limit, and turn away every later dial of the pair meanwhile. So for each stage the
//! server relays that another must follow (the initiator's first, the responder's answer) it
//! notes who waits, and for which exchange. If the next stage is not relayed within
//! `ServerMiscSettings::unanswered_exchanges`, both ends are sent a refusal on the exchange's
//! ticket, in the words of one from their peer, which every admitted version ends its half on.
//! The routes the exchange was accepted over end as with any refusal (`end_refused_route`).
//! An end that has a link with the peer keeps it.

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter;
use crate::proto::peer::negotiation::ended_exchange::refusal;
use crate::proto::peer::peer_crypt::KeyExchangeProcess;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::session_map::{DeviceTarget, SessionKey};
use crate::proto::state_container::relay_route::end_refused_route;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::SecurityLevel;
use std::collections::HashMap;
use std::time::Duration;

/// What one relayed stage does to the wait of the end that sent it, and to its peer's.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Relayed {
    /// The initiator's first stage: the initiator waits.
    First(Ticket),
    /// The responder's: it answers the initiator, and the responder waits.
    Answer(Ticket),
    /// The initiator's last: it answers the responder, and nobody waits.
    Last,
    /// Not a stage of the exchange: no wait begins or ends with it.
    Other,
}

impl Relayed {
    pub(crate) fn of(stage: &KeyExchangeProcess) -> Self {
        match stage {
            KeyExchangeProcess::Stage0(.., connection) => Self::First(*connection),
            KeyExchangeProcess::Stage1(.., connection) => Self::Answer(*connection),
            KeyExchangeProcess::Stage2(..) => Self::Last,
            KeyExchangeProcess::HolePunchFailed => Self::Other,
        }
    }

    /// The exchange its sender now waits on.
    fn awaits(self) -> Option<Ticket> {
        match self {
            Self::First(connection) | Self::Answer(connection) => Some(connection),
            Self::Last | Self::Other => None,
        }
    }

    fn answers(self) -> bool {
        matches!(self, Self::Answer(_) | Self::Last)
    }
}

/// The exchanges one session waits on, by peer: at most one each, the latest.
#[derive(Default)]
pub(crate) struct AwaitedStages(HashMap<u64, Ticket>);

impl AwaitedStages {
    fn wait(&mut self, peer_cid: u64, exchange: Ticket) {
        let _ = self.0.insert(peer_cid, exchange);
    }

    pub(crate) fn answered(&mut self, peer_cid: u64) {
        let _ = self.0.remove(&peer_cid);
    }

    /// Takes the wait on `exchange` with `peer_cid`; `false` when it was answered, or another
    /// exchange took its place.
    fn take(&mut self, peer_cid: u64, exchange: Ticket) -> bool {
        if self.0.get(&peer_cid) != Some(&exchange) {
            return false;
        }
        self.0.remove(&peer_cid).is_some()
    }
}

/// `session` sent a stage of the exchange on `ticket`, which is about to be relayed to `peer`:
/// before it is, so that its answer never comes first.
pub(crate) fn relaying<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer: SessionKey,
    stage: Relayed,
    ticket: Ticket,
) {
    let Some(limit) = session
        .account_manager
        .get_misc_settings()
        .unanswered_exchanges
    else {
        return;
    };
    let Some(sender) = session.session_key() else {
        return;
    };
    if stage.answers() {
        session.session_manager.stage_answered(peer, sender.cid);
    }
    let Some(exchange) = stage.awaits() else {
        return;
    };
    inner_mut_state!(session.state_container)
        .awaited_stages
        .wait(peer.cid, exchange);
    let session = session.as_weak();
    spawn!(async move {
        citadel_io::time::sleep(limit).await;
        if let Some(session) = CitadelSession::upgrade_weak(&session) {
            refuse_if_unanswered(&session, sender, peer, exchange, ticket, limit).await;
        }
    });
}

async fn refuse_if_unanswered<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    sender: SessionKey,
    peer: SessionKey,
    exchange: Ticket,
    ticket: Ticket,
    limit: Duration,
) {
    if !inner_mut_state!(session.state_container)
        .awaited_stages
        .take(peer.cid, exchange)
    {
        return;
    }
    let error = unanswered(limit);
    log::info!(target: "citadel", "The key exchange of {} and {} on {ticket} ends: {error}", sender.cid, peer.cid);
    if end_refused_route(
        &inner_state!(session.state_container).active_virtual_connections,
        peer.cid,
        ticket,
        &error,
    ) {
        inner!(session.session_manager).end_route_back(sender.cid, peer);
    }
    // The peer of a crossed dial knows the exchange by its own dial's ticket.
    let peers_ticket = session
        .hypernode_peer_layer
        .inner
        .write()
        .await
        .take_mapped_ticket(peer.cid, ticket)
        .unwrap_or(ticket);
    let timestamp = session.time_tracker.get_global_time_ns();
    for (to, from, ticket) in [(sender, peer, ticket), (peer, sender, peers_ticket)] {
        let signal = refusal(from.cid, to.cid, ticket, error.clone());
        let sent = inner!(session.session_manager).send_signal_to_peer_direct(
            DeviceTarget::One(to),
            |ratchet| {
                packet_crafter::peer_cmd::craft_peer_signal(
                    ratchet,
                    signal.clone(),
                    ticket,
                    timestamp,
                    SecurityLevel::Standard,
                )
            },
        );
        if let Err(err) = sent {
            log::info!(target: "citadel", "{} is not told that its key exchange with {} ended: {err}", to.cid, from.cid);
        }
    }
}

/// What both ends are told.
fn unanswered(limit: Duration) -> String {
    format!("The key exchange got no answer within {}s", limit.as_secs())
}

/// What the sender of a stage is told when the pair has no accepted connection to relay it over:
/// the exchange it belongs to ended.
pub(crate) const NO_ACCEPTED_CONNECTION: &str =
    "The key exchange ended: the pair has no accepted connection";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stage_that_was_answered_or_replaced_is_not_refused() {
        let mut waits = AwaitedStages::default();
        assert!(!waits.take(7, Ticket(1)), "nothing was sent");
        waits.wait(7, Ticket(1));
        assert!(!waits.take(8, Ticket(1)), "another peer's");
        waits.wait(7, Ticket(2));
        assert!(!waits.take(7, Ticket(1)), "a later exchange took its place");
        assert!(waits.take(7, Ticket(2)));
        assert!(!waits.take(7, Ticket(2)), "refused twice");
        waits.wait(7, Ticket(3));
        waits.answered(7);
        assert!(!waits.take(7, Ticket(3)));
    }

    #[test]
    fn each_stage_but_the_last_waits_and_each_but_the_first_answers() {
        let id = Ticket(4);
        assert_eq!(
            (Relayed::First(id).awaits(), Relayed::First(id).answers()),
            (Some(id), false)
        );
        assert_eq!(
            (Relayed::Answer(id).awaits(), Relayed::Answer(id).answers()),
            (Some(id), true)
        );
        assert_eq!(
            (Relayed::Last.awaits(), Relayed::Last.answers()),
            (None, true)
        );
        assert_eq!(
            (Relayed::Other.awaits(), Relayed::Other.answers()),
            (None, false)
        );
    }
}
