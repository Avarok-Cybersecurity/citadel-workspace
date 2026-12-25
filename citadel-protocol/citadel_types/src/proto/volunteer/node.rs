//! One node's volunteer relaying: the three roles over the node's one tunnel table and
//! forwarding plane, behind the version gate (VOLUNTEER-RELAY.md §2.8). A message from a peer
//! below the gate is never acted on, and nothing is ever sent to one: the rule is never to send,
//! not to trust old nodes to ignore. Pure: what the node knows about its peers comes through
//! [`PeerDirectory`], and the caller sends, waits and raises the events.

use std::time::Duration;

use super::frame::inner_mtu;
use super::{
    AdvertBook, AdvertPacer, AttemptAsk, AttemptRefusal, ForwardingPlane, Leg, LegState,
    NodeSettings, NodeStep, Outbound, PeerDirectory, RequesterRole, TargetRole, TunnelCloseReason,
    TunnelEnd, TunnelTable, TunnelWish, VolunteerControl, VolunteerEvent, VolunteerRole,
};
#[cfg(feature = "vpn")]
use super::{VpnRoleBook, VpnRoleTeller};

#[path = "node_dispatch.rs"]
mod dispatch;

pub struct VolunteerNode<L: Leg> {
    settings: NodeSettings,
    plane: ForwardingPlane<L>,
    volunteer: VolunteerRole,
    target: TargetRole,
    requester: RequesterRole,
    pacer: AdvertPacer,
    book: AdvertBook,
    #[cfg(feature = "vpn")]
    vpn_teller: VpnRoleTeller,
    #[cfg(feature = "vpn")]
    vpn_roles: VpnRoleBook,
}

impl<L: Leg> VolunteerNode<L> {
    pub fn new(settings: NodeSettings, now: Duration) -> Self {
        let table = TunnelTable::new(&settings.volunteer, now);
        let mut plane = ForwardingPlane::new(table);
        let volunteer = &settings.volunteer;
        plane.set_vpn_relay(volunteer.vpn_relay(), volunteer.vpn_limits(), now);
        Self {
            settings,
            plane,
            volunteer: VolunteerRole::default(),
            target: TargetRole::default(),
            requester: RequesterRole::default(),
            pacer: AdvertPacer::default(),
            book: AdvertBook::default(),
            #[cfg(feature = "vpn")]
            vpn_teller: VpnRoleTeller::default(),
            #[cfg(feature = "vpn")]
            vpn_roles: VpnRoleBook::default(),
        }
    }

    pub fn settings(&self) -> &NodeSettings {
        &self.settings
    }

    pub fn plane_mut(&mut self) -> &mut ForwardingPlane<L> {
        &mut self.plane
    }

    pub fn adverts(&self) -> &AdvertBook {
        &self.book
    }

    /// New settings, at runtime. Tunnels beyond the new caps close, newest first; all of them
    /// when volunteering is turned off. Both ends of each are told, so their routes end now.
    pub fn set_settings(
        &mut self,
        dir: &impl PeerDirectory,
        settings: NodeSettings,
        now: Duration,
    ) -> NodeStep {
        let ends = self.plane.table_mut().ends();
        let closed = self.plane.table_mut().apply(&settings.volunteer, now);
        let volunteer = &settings.volunteer;
        self.plane
            .set_vpn_relay(volunteer.vpn_relay(), volunteer.vpn_limits(), now);
        self.settings = settings;
        let mut step = NodeStep::default();
        for (id, a, c) in ends {
            if closed.iter().any(|t| t.id == id) {
                for end in [a, c] {
                    let close = VolunteerControl::TunnelClose { tid: end.tid };
                    step.out.push(Outbound::now(end.peer, close));
                }
            }
        }
        step.events = closed
            .into_iter()
            .map(VolunteerEvent::TunnelClosed)
            .collect();
        gated(dir, step)
    }

    /// Starts an attempt to reach `wish.target` through `wish.forwarder`.
    pub fn attempt(
        &mut self,
        dir: &impl PeerDirectory,
        wish: TunnelWish,
        now: Duration,
    ) -> Result<NodeStep, AttemptRefusal> {
        let ask = AttemptAsk {
            target: wish.target,
            forwarder: wish.forwarder,
            classes: wish.classes,
            est_kbps: wish.est_kbps,
            nonce: wish.nonce,
            policy: &self.settings.use_policy,
            relay_only: self.settings.relay_only,
            all_at_version: dir.at_gate(wish.target) && dir.at_gate(wish.forwarder),
        };
        let out = self.requester.start(ask, now)?;
        Ok(gated(
            dir,
            NodeStep {
                out: out.to_vec(),
                ..NodeStep::default()
            },
        ))
    }

    /// One control message from `from`.
    pub fn on_message(
        &mut self,
        dir: &impl PeerDirectory,
        from: u64,
        msg: VolunteerControl,
        entropy: u32,
        now: Duration,
    ) -> NodeStep {
        if !dir.at_gate(from) {
            return NodeStep::default();
        }
        let step = self.dispatch(dir, from, msg, entropy, now);
        gated(dir, step)
    }

    /// Timeouts, expiry and idle tunnels.
    pub fn tick(&mut self, dir: &impl PeerDirectory, entropy: u32, now: Duration) -> NodeStep {
        let mut step = NodeStep::of(self.volunteer.expire(self.plane.table_mut(), entropy, now));
        step.failed = self.requester.expire(now);
        self.target.prune(now);
        let idle = self.settings.volunteer.idle_timeout();
        let reaped = self.plane.table_mut().reap_idle(idle, now);
        step.events
            .extend(reaped.into_iter().map(VolunteerEvent::TunnelClosed));
        gated(dir, step)
    }

    /// The node's links changed: every tunnel with an end whose leg is no longer a usable direct
    /// leg (not direct, or too small for QUIC's minimum through the tunnel header) closes, and
    /// the other end is told.
    pub fn on_legs_changed(&mut self, dir: &impl PeerDirectory, now: Duration) -> NodeStep {
        let usable = |peer: u64| {
            dir.leg(peer) == LegState::Direct
                && dir
                    .leg_datagram(peer)
                    .is_some_and(|d| inner_mtu(d, d).is_some())
        };
        let mut step = NodeStep::default();
        for (id, a, c) in self.plane.table_mut().ends() {
            let lost: Vec<TunnelEnd> = [a, c].into_iter().filter(|e| !usable(e.peer)).collect();
            if lost.is_empty() {
                continue;
            }
            let table = self.plane.table_mut();
            if let Some(closed) = table.close(id, TunnelCloseReason::LegLost, now) {
                step.events.push(VolunteerEvent::TunnelClosed(closed));
            }
            for other in [a, c].into_iter().filter(|e| !lost.contains(e)) {
                let close = VolunteerControl::TunnelClose { tid: other.tid };
                step.out.push(Outbound::now(other.peer, close));
            }
        }
        gated(dir, step)
    }

    /// The advert due to `peer` now, if any: only to a direct peer at the gate.
    pub fn advert_for(
        &mut self,
        dir: &impl PeerDirectory,
        peer: u64,
        now: Duration,
    ) -> Option<Outbound> {
        if !dir.at_gate(peer) || dir.leg(peer) != LegState::Direct {
            return None;
        }
        let open = self.plane.table_mut().len();
        let advert = self.pacer.next(peer, &self.settings.volunteer, open, now)?;
        Some(Outbound::now(peer, VolunteerControl::Advert(advert)))
    }
}

#[cfg(feature = "vpn")]
impl<L: Leg> VolunteerNode<L> {
    /// What this node tells `peer` of its VPN relay now, if anything: only to a direct peer at
    /// the VPN tag's version (`VpnRoleTeller`).
    pub fn vpn_role_for(
        &mut self,
        dir: &impl PeerDirectory,
        peer: u64,
        now: Duration,
    ) -> Option<Outbound> {
        if !dir.at_vpn_tag(peer) || dir.leg(peer) != LegState::Direct {
            return None;
        }
        let on = self
            .vpn_teller
            .next(peer, self.settings.volunteer.vpn_relay(), now)?;
        Some(Outbound::now(peer, VolunteerControl::VpnRelay { on }))
    }

    /// Whether `volunteer` relays VPN frames now, by its last word (`VpnRoleBook`).
    pub fn vpn_relays(&self, volunteer: u64) -> bool {
        self.vpn_roles.relays(volunteer)
    }
}

/// Drops every message addressed to a peer below the gate.
fn gated(dir: &impl PeerDirectory, mut step: NodeStep) -> NodeStep {
    step.out.retain(|o| dir.at_gate(o.to));
    step
}
