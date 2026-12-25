//! Whether the volunteer forwarding a connection's route relays its VPN traffic
//! (docs/plans/vpn/08-relay-and-paths.md, "On a volunteer's route"): only when the route was made
//! with a VPN channel, both ends and the volunteer at `VOLUNTEER_VPN_SINCE`, and the volunteer's
//! last word says it relays VPN frames. Read for every VPN packet while the path is PeerRelay;
//! what waits for a route to carry VPN wakes on its changes.

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::tokio::sync::watch;

use super::p2p_path::P2pPathCell;

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum VolunteerVpn {
    /// The route has no VPN channel: no route through a volunteer, or one made with an end or a
    /// volunteer older than `VOLUNTEER_VPN_SINCE`.
    #[default]
    NoChannel,
    /// The route has a VPN channel, and the volunteer says it does not relay VPN frames, or has
    /// said nothing yet.
    #[cfg_attr(
        target_family = "wasm",
        expect(
            dead_code,
            reason = "a browser holds no route through a volunteer until its links join (VR4)"
        )
    )]
    Declined,
    Relays,
}

impl VolunteerVpn {
    #[cfg_attr(
        target_family = "wasm",
        expect(
            dead_code,
            reason = "a browser holds no route through a volunteer until its links join (VR4)"
        )
    )]
    pub(crate) fn of(channel: bool, relays: bool) -> Self {
        match (channel, relays) {
            (false, _) => Self::NoChannel,
            (true, false) => Self::Declined,
            (true, true) => Self::Relays,
        }
    }
}

/// The current route's [`VolunteerVpn`], as it changes, and whether the route held ready for a
/// move (`VolunteerSlot::held`) would carry VPN: its volunteer relays it on its VPN channel.
#[derive(Debug, Default)]
pub(crate) struct VolunteerVpnState(watch::Sender<VolunteerVpn>, AtomicBool);

impl P2pPathCell {
    pub(crate) fn volunteer_vpn(&self) -> VolunteerVpn {
        *self.volunteer_slot().vpn.0.borrow()
    }

    #[cfg_attr(
        target_family = "wasm",
        expect(
            dead_code,
            reason = "a browser holds no route through a volunteer until its links join (VR4)"
        )
    )]
    pub(crate) fn set_volunteer_vpn(&self, now: VolunteerVpn) {
        self.volunteer_slot()
            .vpn
            .0
            .send_if_modified(|held| std::mem::replace(held, now) != now);
    }

    /// Whether the route held ready for a move would carry VPN, as its keeper last read it.
    pub(crate) fn held_carries_vpn(&self) -> bool {
        self.volunteer_slot().vpn.1.load(Ordering::Acquire)
    }

    #[cfg_attr(all(target_family = "wasm", not(feature = "vpn")), expect(dead_code))]
    pub(crate) fn subscribe_volunteer_vpn(&self) -> watch::Receiver<VolunteerVpn> {
        self.volunteer_slot().vpn.0.subscribe()
    }
}

#[cfg(not(target_family = "wasm"))]
impl P2pPathCell {
    /// Set by the held route's keeper before the route is held, and as its volunteer's word changes.
    pub(crate) fn set_held_carries_vpn(&self, carries: bool) {
        self.volunteer_slot()
            .vpn
            .1
            .store(carries, Ordering::Release);
    }

    /// Records whether the route held through `forwarder` would carry VPN (`relay_remake` reads
    /// it): it has a VPN `channel`, and the volunteer's last word, as `hub` holds it, says it
    /// relays VPN frames.
    pub(crate) fn record_held_vpn(
        &self,
        hub: &super::volunteer::hubs::VolunteerHub,
        forwarder: u64,
        channel: bool,
    ) {
        let vpn = VolunteerVpn::of(channel, hub.relays_vpn(forwarder));
        self.set_held_carries_vpn(vpn == VolunteerVpn::Relays);
    }

    /// The volunteer whose route both ends hold, by what the peer last told, while it is not
    /// winding down.
    pub(crate) fn both_hold(&self) -> Option<u64> {
        let slot = self.volunteer_slot();
        let held = slot.route().is_some_and(|r| !r.closing);
        let theirs = slot.theirs.lock().map(|t| t.forwarder);
        slot.forwarder().filter(|f| held && theirs == Some(*f))
    }

    /// Keeps this connection's [`VolunteerVpn`] current for the route just attached through
    /// `forwarder`, until another route attaches or the connection's cell is gone.
    pub(crate) async fn follow_volunteer(
        self,
        hub: std::sync::Arc<super::volunteer::hubs::VolunteerHub>,
        forwarder: u64,
        channel: bool,
    ) {
        let mut words = hub.vpn_words();
        let mut attaches = self.quality().subscribe_attaches();
        let _ = attaches.borrow_and_update();
        loop {
            self.set_volunteer_vpn(VolunteerVpn::of(channel, hub.relays_vpn(forwarder)));
            citadel_io::tokio::select! {
                said = words.changed() => if said.is_err() { return },
                _ = attaches.changed() => return,
            }
        }
    }
}
