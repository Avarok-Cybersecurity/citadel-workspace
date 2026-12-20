//! The volunteer's half of tunnel setup and teardown (VOLUNTEER-RELAY.md §2.3 steps 2–6). An
//! admitted request reserves a tunnel at once, so concurrent offers cannot overcommit the caps;
//! the reservation is released when the target declines or does not answer in
//! [`OFFER_TIMEOUT`]. Every refusal, decline and timeout reaches the requester as the same
//! `Unavailable` after a jittered delay.

use std::collections::HashMap;
use std::time::Duration;

use super::{
    admit, Admission, LegState, Outbound, RequestLimiter, RttBucket, Step, TunnelAsk,
    TunnelCloseReason, TunnelEnd, TunnelId, TunnelOpenError, TunnelTable, VolunteerControl,
    VolunteerEvent, VolunteerRefusal, VolunteerRelayConfig, WireAnswer,
};
use crate::proto::PathClasses;

pub const OFFER_TIMEOUT: Duration = Duration::from_secs(10);

/// What the volunteer knows about the two ends of one request.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct RequestView {
    pub requester_leg: LegState,
    pub target_leg: LegState,
    pub in_scope: bool,
    pub all_at_version: bool,
    /// The inner connection's MTU through both legs (`frame::inner_mtu`); `None` when either
    /// leg cannot carry QUIC's minimum, and the tunnel is refused.
    pub mtu: Option<u16>,
}

/// One tunnel request, as it arrived from `requester`.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct IncomingRequest {
    pub requester: u64,
    pub req_id: u64,
    pub target: u64,
    pub classes: PathClasses,
    pub nonce: super::RelayNonce,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Pending {
    requester: u64,
    req_id: u64,
    target: u64,
    tunnel: TunnelId,
    end_a: TunnelEnd,
    end_c: TunnelEnd,
    mtu: u16,
    at: Duration,
}

#[derive(Clone, Debug, Default)]
pub struct VolunteerRole {
    limiter: RequestLimiter,
    pending: HashMap<u64, Pending>,
    next_offer: u64,
}

impl VolunteerRole {
    pub fn on_request(
        &mut self,
        cfg: &VolunteerRelayConfig,
        table: &mut TunnelTable,
        req: IncomingRequest,
        view: RequestView,
        entropy: u32,
        now: Duration,
    ) -> Step {
        let ask = TunnelAsk {
            requester: req.requester,
            target: req.target,
            classes: req.classes,
            requester_leg: view.requester_leg,
            target_leg: view.target_leg,
            in_scope: view.in_scope,
            all_at_version: view.all_at_version,
            outstanding_for_pair: self.outstanding(req.requester, req.target),
        };
        let open = table.open_tunnels(req.requester, req.target);
        let classes = match admit(cfg, open, &ask, &mut self.limiter, now) {
            Admission::Admit { classes } => classes,
            Admission::Refuse(reason) => return refused(&req, reason, entropy),
        };
        let Some(mtu) = view.mtu else {
            return refused(&req, VolunteerRefusal::NoDirectLeg, entropy);
        };
        let (tunnel, end_a, end_c) = match table.open(req.requester, req.target, classes, now) {
            Ok(opened) => opened,
            Err(TunnelOpenError::AtPeerTunnelCap) => {
                return refused(&req, VolunteerRefusal::AtPeerTunnelCap, entropy)
            }
            Err(_) => return refused(&req, VolunteerRefusal::AtTunnelCap, entropy),
        };
        let offer_id = self.next_offer;
        self.next_offer = self.next_offer.wrapping_add(1);
        self.pending.insert(
            offer_id,
            Pending {
                requester: req.requester,
                req_id: req.req_id,
                target: req.target,
                tunnel,
                end_a,
                end_c,
                mtu,
                at: now,
            },
        );
        let offer = VolunteerControl::TunnelOffer {
            offer_id,
            from: req.requester,
            classes,
            nonce: req.nonce,
            tid: end_c.tid,
        };
        Step {
            out: vec![Outbound::now(req.target, offer)],
            events: vec![],
        }
    }

    /// The target accepted. Ignored unless it comes from the peer the offer went to.
    /// `peer_rtt` is the volunteer's own measure of its link to the target, if it has one.
    pub fn on_accept(&mut self, from: u64, offer_id: u64, peer_rtt: Option<Duration>) -> Step {
        let Some(p) = self.take_from(from, offer_id) else {
            return Step::default();
        };
        let ready = VolunteerControl::TunnelReady {
            req_id: p.req_id,
            tid: p.end_a.tid,
            peer_rtt: peer_rtt.map(RttBucket::of),
            mtu: p.mtu,
        };
        Step {
            out: vec![Outbound::now(p.requester, ready)],
            events: vec![VolunteerEvent::TunnelOpened {
                id: p.tunnel,
                a: p.end_a,
                c: p.end_c,
            }],
        }
    }

    /// The target declined. Ignored unless it comes from the peer the offer went to.
    pub fn on_decline(
        &mut self,
        table: &mut TunnelTable,
        from: u64,
        offer_id: u64,
        entropy: u32,
        now: Duration,
    ) -> Step {
        match self.take_from(from, offer_id) {
            Some(p) => release(table, p, entropy, now),
            None => Step::default(),
        }
    }

    /// Releases every offer the target has not answered in [`OFFER_TIMEOUT`].
    pub fn expire(&mut self, table: &mut TunnelTable, entropy: u32, now: Duration) -> Step {
        let late: Vec<u64> = self
            .pending
            .iter()
            .filter(|(_, p)| now.saturating_sub(p.at) >= OFFER_TIMEOUT)
            .map(|(id, _)| *id)
            .collect();
        let mut step = Step::default();
        for id in late {
            let p = self.pending.remove(&id).expect("listed above");
            let s = release(table, p, entropy, now);
            step.out.extend(s.out);
        }
        step
    }

    /// An end closed its tunnel: close it and tell the other end. Only an end of the tunnel
    /// can close it.
    pub fn on_close(
        &mut self,
        table: &mut TunnelTable,
        from: u64,
        tid: u32,
        now: Duration,
    ) -> Step {
        let end = TunnelEnd { peer: from, tid };
        let Some(id) = table.id_of(end) else {
            return Step::default();
        };
        let other = table.destination(end);
        self.pending.retain(|_, p| p.tunnel != id);
        let mut step = Step::default();
        if let Some(closed) = table.close(id, TunnelCloseReason::EndpointClosed, now) {
            step.events.push(VolunteerEvent::TunnelClosed(closed));
        }
        if let Some(other) = other {
            step.out.push(Outbound::now(
                other.peer,
                VolunteerControl::TunnelClose { tid: other.tid },
            ));
        }
        step
    }

    pub fn pending(&self) -> usize {
        self.pending.len()
    }

    fn outstanding(&self, requester: u64, target: u64) -> bool {
        self.pending
            .values()
            .any(|p| p.requester == requester && p.target == target)
    }

    fn take_from(&mut self, from: u64, offer_id: u64) -> Option<Pending> {
        match self.pending.get(&offer_id) {
            Some(p) if p.target == from => self.pending.remove(&offer_id),
            _ => None,
        }
    }
}

fn refused(req: &IncomingRequest, reason: VolunteerRefusal, entropy: u32) -> Step {
    Step {
        out: vec![unavailable(req.requester, req.req_id, entropy)],
        events: vec![VolunteerEvent::Refused {
            requester: req.requester,
            reason,
        }],
    }
}

fn release(table: &mut TunnelTable, p: Pending, entropy: u32, now: Duration) -> Step {
    let _ = table.close(p.tunnel, TunnelCloseReason::NotAccepted, now);
    Step {
        out: vec![unavailable(p.requester, p.req_id, entropy)],
        events: vec![],
    }
}

fn unavailable(requester: u64, req_id: u64, entropy: u32) -> Outbound {
    Outbound {
        to: requester,
        msg: VolunteerControl::Unavailable { req_id },
        delay: WireAnswer::delay(entropy),
    }
}
