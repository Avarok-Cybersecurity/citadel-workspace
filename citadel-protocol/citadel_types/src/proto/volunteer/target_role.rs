//! The target's half of tunnel setup (VOLUNTEER-RELAY.md §2.3 steps 1 and 5). The target accepts
//! a volunteer's offer only when it permits peer relaying through that volunteer (S4: never
//! under RelayOnly), still holds a live connection to the requester, everyone is at the version
//! gate, and the requester announced exactly this tunnel (S2).

use std::time::Duration;

use super::{IntentStore, PeerRelayUse, RelayNonce, VolunteerControl};
use crate::proto::PathClasses;

/// What the target knows when an offer arrives.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct OfferContext<'a> {
    pub policy: &'a PeerRelayUse,
    /// The target's TURN config hides its address: peer relaying would reveal it to the
    /// volunteer, so it is refused.
    pub relay_only: bool,
    /// The volunteer falls within `policy`'s scope.
    pub forwarder_in_scope: bool,
    pub live_with_requester: bool,
    pub all_at_version: bool,
}

/// One offer, as it arrived from `forwarder`.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct IncomingOffer {
    pub forwarder: u64,
    pub offer_id: u64,
    pub requester: u64,
    pub classes: PathClasses,
    pub nonce: RelayNonce,
    pub tid: u32,
}

/// Why the target declined. Local only.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum OfferRefusal {
    BelowVersion,
    RelayOnly,
    NotPermitted,
    OutOfScope,
    NoSessionWithRequester,
    NoIntent,
}

/// An accepted tunnel: the target reaches the requester through `forwarder` with `tid`.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct AcceptedTunnel {
    pub attempt_id: u64,
    pub forwarder: u64,
    pub requester: u64,
    pub tid: u32,
    pub classes: PathClasses,
}

#[derive(Clone, Debug, Default)]
pub struct TargetRole {
    intents: IntentStore,
}

impl TargetRole {
    /// The requester announced a tunnel through `forwarder`.
    pub fn on_intent(
        &mut self,
        requester: u64,
        attempt_id: u64,
        forwarder: u64,
        nonce: RelayNonce,
        now: Duration,
    ) -> bool {
        self.intents
            .record(requester, attempt_id, forwarder, nonce, now)
    }

    /// Decides on an offer: the reply to send the forwarder, and the tunnel when accepted. The
    /// intent is consumed only when everything else allows the tunnel.
    pub fn on_offer(
        &mut self,
        offer: IncomingOffer,
        ctx: OfferContext<'_>,
        now: Duration,
    ) -> (VolunteerControl, Result<AcceptedTunnel, OfferRefusal>) {
        let verdict = self.decide(&offer, ctx, now);
        let reply = match verdict {
            Ok(_) => VolunteerControl::TunnelAccept {
                offer_id: offer.offer_id,
            },
            Err(_) => VolunteerControl::TunnelDecline {
                offer_id: offer.offer_id,
            },
        };
        (reply, verdict)
    }

    pub fn prune(&mut self, now: Duration) {
        self.intents.prune(now);
    }

    fn decide(
        &mut self,
        offer: &IncomingOffer,
        ctx: OfferContext<'_>,
        now: Duration,
    ) -> Result<AcceptedTunnel, OfferRefusal> {
        if !ctx.all_at_version {
            return Err(OfferRefusal::BelowVersion);
        }
        if ctx.relay_only {
            return Err(OfferRefusal::RelayOnly);
        }
        if *ctx.policy == PeerRelayUse::Never {
            return Err(OfferRefusal::NotPermitted);
        }
        if !ctx.forwarder_in_scope {
            return Err(OfferRefusal::OutOfScope);
        }
        if !ctx.live_with_requester {
            return Err(OfferRefusal::NoSessionWithRequester);
        }
        let attempt_id = self
            .intents
            .take(offer.requester, offer.forwarder, &offer.nonce, now)
            .ok_or(OfferRefusal::NoIntent)?;
        Ok(AcceptedTunnel {
            attempt_id,
            forwarder: offer.forwarder,
            requester: offer.requester,
            tid: offer.tid,
            classes: offer.classes,
        })
    }
}
