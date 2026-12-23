//! A pair's route through a volunteer (VOLUNTEER-RELAY.md §2.3, steps 7–8). Once this session
//! holds an end of a tunnel towards the peer, the two ends tell each other what each learnt of
//! it, open an ordinary QUIC connection through it, confirm its certificates on their own topic,
//! and hold it for the PeerRelay stage to take (`establisher`). Held, it is measured into the
//! cell's volunteer slot. It is never attached here: only the link's manager attaches routes.

use std::sync::Arc;

use citadel_io::Mutex;
use citadel_types::proto::volunteer::frame::QUIC_MIN_DATAGRAM;
use citadel_types::proto::PathClasses;
use serde::{Deserialize, Serialize};

use super::turn::RelayedPath;
use crate::proto::peer::volunteer::hub_tunnels::TunnelNotice;
use crate::proto::peer::volunteer::hubs::VolunteerHub;

/// What one end tells the other of the tunnel it holds an end of: the requester learnt the
/// route's MTU from the volunteer, the target the classes the volunteer granted.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct RouteHello {
    pub(crate) forwarder: u64,
    pub(crate) mtu: Option<u16>,
    pub(crate) classes: Option<PathClasses>,
}

impl From<TunnelNotice> for RouteHello {
    fn from(n: TunnelNotice) -> Self {
        Self {
            forwarder: n.forwarder,
            mtu: n.mtu,
            classes: n.classes,
        }
    }
}

/// A route both ends agree on.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct AgreedRoute {
    pub(crate) forwarder: u64,
    pub(crate) mtu: u16,
    pub(crate) classes: PathClasses,
}

/// The route both ends hold ends of, or `None`: they must name the same volunteer, exactly one
/// of them must be the requester (who knows the MTU) and the other the target (who knows the
/// classes), the MTU must carry QUIC, and the volunteer must have granted something.
pub(crate) fn agree_route(mine: &RouteHello, theirs: &RouteHello) -> Option<AgreedRoute> {
    if mine.forwarder != theirs.forwarder {
        return None;
    }
    let (mtu, classes) = match (mine.mtu, mine.classes, theirs.mtu, theirs.classes) {
        (Some(mtu), None, None, Some(classes)) | (None, Some(classes), Some(mtu), None) => {
            (mtu, classes)
        }
        _ => return None,
    };
    if usize::from(mtu) < QUIC_MIN_DATAGRAM || classes == PathClasses::NONE {
        return None;
    }
    Some(AgreedRoute {
        forwarder: mine.forwarder,
        mtu,
        classes,
    })
}

/// Which end listens: the lower CID, as on every route of the design (§2.3 step 7).
pub(crate) fn listens(local_cid: u64, peer_cid: u64) -> bool {
    local_cid < peer_cid
}

/// Which end asks a volunteer for the pair's tunnel: the one that listens on it. Only one may:
/// two crossing asks give each end the requester's half of one tunnel and the target's half of
/// the other, and the route is agreed on neither (the NAT lab, both ends on TURN).
pub(crate) fn asks_for_tunnel(local_cid: u64, peer_cid: u64) -> bool {
    listens(local_cid, peer_cid)
}

/// This session's end of a tunnel, given back to its hub when dropped unless a route took it.
pub(crate) struct TunnelEndpoint {
    hub: Arc<VolunteerHub>,
    forwarder: u64,
    tid: u32,
    taken: bool,
}

impl TunnelEndpoint {
    pub(crate) fn new(hub: Arc<VolunteerHub>, forwarder: u64, tid: u32) -> Self {
        Self {
            hub,
            forwarder,
            tid,
            taken: false,
        }
    }
}

impl Drop for TunnelEndpoint {
    fn drop(&mut self) {
        if !self.taken {
            self.hub.close_endpoint(self.forwarder, self.tid);
        }
    }
}

/// A held route: its unsealed QUIC connection, the certificate this end presented on it, and the
/// tunnel end it runs through.
pub(crate) struct HeldTunnel {
    pub(crate) path: RelayedPath,
    pub(crate) local_digest: [u8; 32],
    pub(crate) epoch: u64,
    pub(crate) endpoint: TunnelEndpoint,
}

impl HeldTunnel {
    /// The route for a stage to attach. Its tunnel end is now the route's: the hub frees it once
    /// the route's socket is gone (`VolunteerHub::on_frame`).
    pub(crate) fn into_route(self) -> (RelayedPath, [u8; 32]) {
        let HeldTunnel {
            path,
            local_digest,
            mut endpoint,
            ..
        } = self;
        endpoint.taken = true;
        (path, local_digest)
    }
}

/// The pair's held route, if any. A new one replaces the last, which ends it.
pub(crate) struct HeldVolunteerRoute(Mutex<Option<HeldTunnel>>);

impl HeldVolunteerRoute {
    pub(crate) fn empty() -> Self {
        Self(Mutex::new(None))
    }

    pub(crate) fn hold(&self, tunnel: HeldTunnel) {
        *self.0.lock() = Some(tunnel);
    }

    /// Whether route `epoch` is still held (neither taken nor replaced).
    pub(crate) fn holds(&self, epoch: u64) -> bool {
        self.0.lock().as_ref().is_some_and(|t| t.epoch == epoch)
    }

    /// Takes the held route for a stage to attach.
    pub(crate) fn take(&self) -> Option<HeldTunnel> {
        self.0.lock().take()
    }

    /// Drops route `epoch` if it is still held.
    pub(crate) fn drop_epoch(&self, epoch: u64) {
        let mut held = self.0.lock();
        if held.as_ref().is_some_and(|t| t.epoch == epoch) {
            *held = None;
        }
    }
}

#[cfg(test)]
#[path = "volunteer_route_tests.rs"]
mod tests;
