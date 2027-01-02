//! Peers' connect requests that wait for this side's answer, by (session, peer).
//!
//! A request asks for one link. It is answered at most once, and it is over when the server
//! stops holding it ([`POSTING_TTL`]), when its session ends, when the person ends the chat's
//! connection, or with the link it was for.
//!
//! That last one needs care. A peer whose end of a link is gone dials at once, and its request
//! can arrive before this end has noticed that the link is over. Dropped with the old link, the
//! request found no answer and the peer's dial hung for its whole timeout. So a link's end drops
//! what arrived before that link was listed, and keeps what arrived after: that asks for the
//! next one.

use citadel_sdk::prelude::PeerSignal;
use citadel_sdk::types::proto::timing::POSTING_TTL;
use std::collections::HashMap;
use web_time::Instant;

/// (session, the peer that asks).
type Pair = (u64, u64);

struct Waiting {
    signal: PeerSignal,
    arrived: Instant,
}

impl Waiting {
    fn is_over(&self, now: Instant) -> bool {
        now.saturating_duration_since(self.arrived) >= POSTING_TTL
    }
}

#[derive(Default)]
pub struct WaitingConnects(HashMap<Pair, Waiting>);

impl WaitingConnects {
    /// Stores the peer's newest request, in place of an earlier one.
    pub(crate) fn arrived(&mut self, pair: Pair, signal: PeerSignal, now: Instant) {
        self.0.retain(|_, waiting| !waiting.is_over(now));
        let arrived = now;
        self.0.insert(pair, Waiting { signal, arrived });
    }

    pub(crate) fn is_waiting(&self, pair: Pair, now: Instant) -> bool {
        self.0.get(&pair).is_some_and(|it| !it.is_over(now))
    }

    /// The request to answer, which is then no longer waiting.
    pub(crate) fn take(&mut self, pair: Pair, now: Instant) -> Option<PeerSignal> {
        let waiting = self.0.remove(&pair)?;
        (!waiting.is_over(now)).then_some(waiting.signal)
    }

    /// Drops what `gone` names, and says how many.
    pub(crate) fn drop_where(&mut self, gone: impl Fn(&Pair) -> bool) -> usize {
        self.drop_if(|pair, _| gone(pair))
    }

    /// The link listed at `listed` ended: drops what `of_link` names and is not for the next one.
    pub(crate) fn link_ended(&mut self, listed: Instant, of_link: impl Fn(&Pair) -> bool) -> usize {
        self.drop_if(|pair, waiting| of_link(pair) && waiting.arrived < listed)
    }

    fn drop_if(&mut self, gone: impl Fn(&Pair, &Waiting) -> bool) -> usize {
        let before = self.0.len();
        self.0.retain(|pair, waiting| !gone(pair, waiting));
        before - self.0.len()
    }

    pub(crate) fn len(&self) -> usize {
        self.0.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_sdk::prelude::{PeerConnectionType, Ticket};
    use std::time::Duration;

    const PAIR: Pair = (1, 2);
    const MS: Duration = Duration::from_millis(1);

    fn request(ticket: u128) -> PeerSignal {
        PeerSignal::PostRegister {
            peer_conn_type: PeerConnectionType::LocalGroupPeer {
                session_cid: PAIR.1,
                peer_cid: PAIR.0,
            },
            inviter_username: "peer".to_string(),
            invitee_username: None,
            ticket_opt: Some(Ticket(ticket)),
            invitee_response: None,
        }
    }

    fn ticket_of(signal: Option<PeerSignal>) -> Option<u128> {
        match signal? {
            PeerSignal::PostRegister { ticket_opt, .. } => ticket_opt.map(|ticket| ticket.0),
            _ => None,
        }
    }

    fn is_pair(pair: &Pair) -> bool {
        *pair == PAIR
    }

    #[test]
    fn a_request_that_arrives_before_the_old_link_is_ended_is_kept_for_the_next() {
        let (mut waiting, listed) = (WaitingConnects::default(), Instant::now());
        waiting.arrived(PAIR, request(7), listed + MS);
        assert_eq!(waiting.link_ended(listed, is_pair), 0);
        assert_eq!(ticket_of(waiting.take(PAIR, listed + 2 * MS)), Some(7));
    }

    #[test]
    fn a_request_that_belonged_to_the_old_link_goes_with_it() {
        let (mut waiting, arrived) = (WaitingConnects::default(), Instant::now());
        waiting.arrived(PAIR, request(7), arrived);
        assert_eq!(waiting.link_ended(arrived + MS, is_pair), 1);
        assert!(!waiting.is_waiting(PAIR, arrived + 2 * MS));
    }

    #[test]
    fn a_link_end_noticed_first_takes_nothing_of_the_request_that_follows() {
        let (mut waiting, listed) = (WaitingConnects::default(), Instant::now());
        waiting.arrived(PAIR, request(6), listed - MS);
        assert_eq!(waiting.link_ended(listed, is_pair), 1);
        waiting.arrived(PAIR, request(7), listed + MS);
        // A second report of the same end.
        assert_eq!(waiting.link_ended(listed, is_pair), 0);
        assert_eq!(ticket_of(waiting.take(PAIR, listed + 2 * MS)), Some(7));
    }

    #[test]
    fn a_request_is_answered_once_and_the_newest_one() {
        let (mut waiting, now) = (WaitingConnects::default(), Instant::now());
        waiting.arrived(PAIR, request(7), now);
        waiting.arrived(PAIR, request(8), now + MS);
        assert_eq!(ticket_of(waiting.take(PAIR, now + MS)), Some(8));
        assert_eq!(ticket_of(waiting.take(PAIR, now + MS)), None);
    }

    #[test]
    fn a_kept_request_does_not_outlive_the_servers_own_limit() {
        let (mut waiting, now) = (WaitingConnects::default(), Instant::now());
        waiting.arrived(PAIR, request(7), now);
        waiting.link_ended(now - MS, is_pair);
        assert!(waiting.is_waiting(PAIR, now + POSTING_TTL - MS));
        assert!(!waiting.is_waiting(PAIR, now + POSTING_TTL));
        assert_eq!(ticket_of(waiting.take(PAIR, now + POSTING_TTL)), None);
        waiting.arrived((3, 4), request(8), now);
        waiting.arrived((5, 6), request(9), now + POSTING_TTL);
        assert_eq!(waiting.len(), 1, "what nobody answered is not held on to");
    }

    #[test]
    fn a_session_that_ends_takes_a_kept_request_with_it() {
        let (mut waiting, listed) = (WaitingConnects::default(), Instant::now());
        waiting.arrived(PAIR, request(7), listed + MS);
        waiting.link_ended(listed, is_pair);
        assert_eq!(waiting.drop_where(|pair| pair.0 == PAIR.0), 1);
        assert_eq!(ticket_of(waiting.take(PAIR, listed + 2 * MS)), None);
    }
}
