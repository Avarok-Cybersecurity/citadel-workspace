//! The volunteer's forwarding plane (VOLUNTEER-RELAY.md §2.4): a frame arrives on one leg, its
//! tunnel id is looked up and rewritten, and it leaves on the other leg. Generic over the leg, so
//! a native volunteer's QUIC connections and a browser's WebRTC data channels share it. No I/O of
//! its own and no clock: the caller passes `now`.

use std::collections::HashMap;
use std::time::Duration;

use bytes::{Bytes, BytesMut};

use super::frame::{classify, rewrite_tid, Framed};
use super::{TunnelEnd, TunnelTable};
use crate::proto::volunteer::{Forward, VpnRelayLimits};
use crate::proto::vpn::{VpnDrop, VpnDrops, VpnRelayGate};

/// One direct link of the volunteer's, as the plane sends on it.
pub trait Leg {
    /// Bytes the link holds unsent now, and the most it holds.
    fn backlog(&self) -> (usize, usize);
    /// Hands `frame` to the link. False when the link refused it.
    fn send(&self, frame: Bytes) -> bool;
}

impl<L: Leg + ?Sized> Leg for Box<L> {
    fn backlog(&self) -> (usize, usize) {
        (**self).backlog()
    }
    fn send(&self, frame: Bytes) -> bool {
        (**self).send(frame)
    }
}

/// What became of one frame.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum PlaneOutcome {
    Forwarded,
    /// The outgoing link was more than half full: the volunteer's own traffic comes first.
    Shed,
    /// Over the tunnel's or the volunteer's bandwidth cap.
    OverCap,
    /// No tunnel has this end.
    Unknown,
    /// The tunnel's other peer has no link now.
    NoLeg,
    /// Not a tunnel frame.
    NotTunnel,
    /// The link refused the frame.
    Refused,
    /// A VPN-tagged frame the VPN gate dropped, with why.
    VpnDropped(VpnDrop),
}

/// The tunnel table and the links its tunnels ride.
pub struct ForwardingPlane<L: Leg> {
    table: TunnelTable,
    legs: HashMap<u64, L>,
    vpn_relay: bool,
    vpn_gate: VpnRelayGate,
}

impl<L: Leg> ForwardingPlane<L> {
    pub fn new(table: TunnelTable) -> Self {
        Self {
            table,
            legs: HashMap::new(),
            vpn_relay: false,
            vpn_gate: VpnRelayGate::new(VpnRelayLimits::UNLIMITED, Duration::ZERO),
        }
    }

    /// The VPN relay setting and its limits: off until set, and only ever on while volunteering
    /// is.
    pub fn set_vpn_relay(&mut self, on: bool, limits: VpnRelayLimits, now: Duration) {
        self.vpn_relay = on;
        self.vpn_gate.set_limits(limits, now);
    }

    /// VPN frames dropped so far, by reason.
    pub fn vpn_drops(&self) -> VpnDrops {
        self.vpn_gate.drops()
    }

    pub fn table(&self) -> &TunnelTable {
        &self.table
    }

    pub fn table_mut(&mut self) -> &mut TunnelTable {
        &mut self.table
    }

    pub fn add_leg(&mut self, peer: u64, leg: L) {
        self.legs.insert(peer, leg);
    }

    pub fn remove_leg(&mut self, peer: u64) -> Option<L> {
        self.legs.remove(&peer)
    }

    /// Forwards one frame that arrived from `from_peer`. The frame is rewritten in place, so a
    /// forwarded datagram is neither copied nor parsed past its header.
    pub fn on_frame(&mut self, from_peer: u64, mut frame: BytesMut, now: Duration) -> PlaneOutcome {
        let Framed::Tunnel { tid, vpn, .. } = classify(&frame) else {
            return PlaneOutcome::NotTunnel;
        };
        let from = TunnelEnd {
            peer: from_peer,
            tid,
        };
        let Some(to) = self.table.destination(from) else {
            return PlaneOutcome::Unknown;
        };
        let Some(leg) = self.legs.get(&to.peer) else {
            return PlaneOutcome::NoLeg;
        };
        let (held, most) = leg.backlog();
        if held * 2 > most {
            return PlaneOutcome::Shed;
        }
        // After the lookup, so a frame for no tunnel never spends the VPN limits.
        let admitted = self
            .vpn_gate
            .admit(vpn, self.vpn_relay, from_peer, frame.len(), now);
        if let Err(drop) = admitted {
            return PlaneOutcome::VpnDropped(drop);
        }
        // A frame is charged to its own class's limits: a VPN frame to the VPN gate's alone.
        let forward = match vpn {
            true => self.table.carry(from, frame.len(), now),
            false => self.table.forward(from, frame.len(), now),
        };
        match forward {
            Forward::To(_) => {}
            Forward::OverCap => return PlaneOutcome::OverCap,
            Forward::Unknown => return PlaneOutcome::Unknown,
        }
        rewrite_tid(&mut frame, to.tid);
        match leg.send(frame.freeze()) {
            true => PlaneOutcome::Forwarded,
            false => PlaneOutcome::Refused,
        }
    }
}
