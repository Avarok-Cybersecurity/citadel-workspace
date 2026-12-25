//! [`VolunteerNode`](super::VolunteerNode)'s handling of each control message.

use std::time::Duration;

use super::super::frame::inner_mtu;
use super::super::{
    IncomingOffer, IncomingRequest, Leg, NodeStep, OfferContext, Outbound, PeerDirectory,
    PeerRelayUse, RequestView, TunnelEnd, VolunteerControl,
};
use super::VolunteerNode;

impl<L: Leg> VolunteerNode<L> {
    pub(super) fn dispatch(
        &mut self,
        dir: &impl PeerDirectory,
        from: u64,
        msg: VolunteerControl,
        entropy: u32,
        now: Duration,
    ) -> NodeStep {
        use VolunteerControl::*;
        match msg {
            RelayIntent {
                attempt_id,
                forwarder,
                nonce,
            } => {
                let _ = self
                    .target
                    .on_intent(from, attempt_id, forwarder, nonce, now);
                NodeStep::default()
            }
            TunnelRequest {
                req_id,
                target,
                classes,
                nonce,
                ..
            } => {
                let req = IncomingRequest {
                    requester: from,
                    req_id,
                    target,
                    classes,
                    nonce,
                };
                let view = self.view(dir, from, target);
                let cfg = &self.settings.volunteer;
                let table = self.plane.table_mut();
                NodeStep::of(
                    self.volunteer
                        .on_request(cfg, table, req, view, entropy, now),
                )
            }
            TunnelOffer {
                offer_id,
                from: requester,
                classes,
                nonce,
                tid,
            } => {
                let offer = IncomingOffer {
                    forwarder: from,
                    offer_id,
                    requester,
                    classes,
                    nonce,
                    tid,
                };
                let ctx = OfferContext {
                    policy: &self.settings.use_policy,
                    relay_only: self.settings.relay_only,
                    forwarder_in_scope: in_policy_scope(dir, from, &self.settings.use_policy),
                    live_with_requester: dir.live(requester),
                    all_at_version: dir.at_gate(requester),
                };
                let (reply, verdict) = self.target.on_offer(offer, ctx, now);
                NodeStep {
                    out: vec![Outbound::now(from, reply)],
                    accepted: verdict.into_iter().collect(),
                    ..NodeStep::default()
                }
            }
            TunnelAccept { offer_id } => {
                let rtt = dir.rtt(from);
                NodeStep::of(self.volunteer.on_accept(from, offer_id, rtt))
            }
            TunnelDecline { offer_id } => {
                let table = self.plane.table_mut();
                NodeStep::of(
                    self.volunteer
                        .on_decline(table, from, offer_id, entropy, now),
                )
            }
            TunnelReady {
                req_id,
                tid,
                peer_rtt,
                mtu,
            } => NodeStep {
                ready: self
                    .requester
                    .on_ready(from, req_id, tid, peer_rtt, mtu)
                    .into_iter()
                    .collect(),
                ..NodeStep::default()
            },
            Unavailable { req_id } => NodeStep {
                failed: self
                    .requester
                    .on_unavailable(from, req_id)
                    .into_iter()
                    .collect(),
                ..NodeStep::default()
            },
            TunnelClose { tid }
                if self
                    .plane
                    .table_mut()
                    .is_reserved(TunnelEnd { peer: from, tid }) =>
            {
                NodeStep {
                    ended: vec![TunnelEnd { peer: from, tid }],
                    ..NodeStep::default()
                }
            }
            TunnelClose { tid } => {
                NodeStep::of(
                    self.volunteer
                        .on_close(self.plane.table_mut(), from, tid, now),
                )
            }
            Advert(advert) => {
                let _ = self.book.observe(from, advert, now);
                NodeStep::default()
            }
            #[cfg(feature = "vpn")]
            VpnRelay { on } => {
                if dir.at_vpn_tag(from) {
                    self.vpn_roles.observe(from, on);
                }
                NodeStep::default()
            }
            // A build without VPN reads no word: its routes have no VPN channel, failing closed.
            #[cfg(not(feature = "vpn"))]
            VpnRelay { .. } => NodeStep::default(),
        }
    }

    fn view(&self, dir: &impl PeerDirectory, requester: u64, target: u64) -> RequestView {
        let scope = self.settings.volunteer.scope();
        let mtu = match (dir.leg_datagram(requester), dir.leg_datagram(target)) {
            (Some(a), Some(c)) => inner_mtu(a, c),
            _ => None,
        };
        RequestView {
            requester_leg: dir.leg(requester),
            target_leg: dir.leg(target),
            in_scope: dir.in_scope(requester, scope) && dir.in_scope(target, scope),
            all_at_version: dir.at_gate(requester) && dir.at_gate(target),
            mtu,
        }
    }
}

fn in_policy_scope(dir: &impl PeerDirectory, forwarder: u64, policy: &PeerRelayUse) -> bool {
    match policy {
        PeerRelayUse::Never => false,
        PeerRelayUse::Volunteers(scope) => dir.in_scope(forwarder, scope),
    }
}
