//! The tunnel ends a native node holds: the socket each route's inner QUIC connection runs over,
//! and the route's VPN channel when it has one (`udp_internal_interface::VolunteerDatagrams`).
//! Both ride the same tunnel id; the frame's channel byte tells them apart, so a VPN packet
//! never enters the inner connection.

use std::sync::Arc;

use bytes::Bytes;
use citadel_io::tokio::sync::mpsc::{self, unbounded_channel, UnboundedSender};
use citadel_types::proto::volunteer::frame::{classify, Framed, TUNNEL_HEADER_LEN};
use citadel_types::proto::volunteer::TunnelEnd;
use citadel_wire::udp_traversal::peer_relay::{PeerRelaySocket, TunnelOutlet};

use super::{Legs, VolunteerHub};
use crate::proto::misc::udp_internal_interface::{VpnCarrierDrops, VpnChannelEnd};

/// Where an end's frames go as they arrive.
pub(super) struct EndInbound {
    quic: UnboundedSender<Bytes>,
    vpn: Option<mpsc::Sender<Bytes>>,
    drops: Arc<VpnCarrierDrops>,
}

/// An end's way to its volunteer: whichever leg the pair has to it now.
#[derive(Debug)]
struct ToVolunteer {
    legs: Legs,
    volunteer: u64,
}

impl TunnelOutlet for ToVolunteer {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        let leg = self.legs.lock().get(&self.volunteer).cloned();
        match leg {
            Some(leg) => TunnelOutlet::send(&*leg, frame),
            None => Err(std::io::Error::from(std::io::ErrorKind::NotConnected)),
        }
    }
}

#[cfg(feature = "vpn")]
impl crate::proto::misc::udp_internal_interface::VpnOutlet for ToVolunteer {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        TunnelOutlet::send(self, frame)
    }

    fn backlog(&self) -> Option<(usize, usize)> {
        let leg = self.legs.lock().get(&self.volunteer).cloned()?;
        Some(citadel_types::proto::volunteer::Leg::backlog(&*leg))
    }
}

/// A tunnel end this node took: the socket the route's inner connection runs over, its VPN
/// channel when the route has one, and what the end drops of VPN traffic.
pub(crate) struct OpenedEnd {
    pub(crate) socket: PeerRelaySocket,
    pub(crate) vpn: Option<VpnChannelEnd>,
    pub(crate) drops: Arc<VpnCarrierDrops>,
}

impl VolunteerHub {
    /// Delivers a tunnel frame to the end this node holds as `(from, tid)`, by its channel;
    /// `false` when it holds none, and the frame is the plane's.
    pub(super) fn to_endpoint(&self, from: u64, tid: u32, frame: &Bytes) -> bool {
        let end = TunnelEnd { peer: from, tid };
        let endpoints = self.plane.endpoints.lock();
        let Some(inbound) = endpoints.get(&end) else {
            return false;
        };
        let payload = frame.slice(TUNNEL_HEADER_LEN..);
        if matches!(classify(frame), Framed::Tunnel { vpn: true, .. }) {
            match &inbound.vpn {
                Some(tx) if tx.try_send(payload).is_ok() => {}
                Some(_) => drop(inbound.drops.shed.fetch_add(1, RELAXED)),
                None => drop(inbound.drops.no_channel.fetch_add(1, RELAXED)),
            }
            return true;
        }
        let gone = inbound.quic.send(payload).is_err();
        drop(endpoints);
        if gone {
            // The route over this end is gone (its socket dropped): the end is free again.
            self.close_endpoint(from, tid);
        }
        true
    }

    /// Becomes the end `tid` of a tunnel `volunteer` forwards. With `vpn_mtu`, the route has a
    /// VPN channel too, no packet on it larger than that. `None` when this node's own table
    /// already uses that end.
    pub(crate) fn open_endpoint(
        &self,
        volunteer: u64,
        tid: u32,
        vpn_mtu: Option<usize>,
    ) -> Option<OpenedEnd> {
        let end = TunnelEnd {
            peer: volunteer,
            tid,
        };
        if !self.plane.node.lock().plane_mut().table_mut().reserve(end) {
            return None;
        }
        let (quic, rx) = unbounded_channel();
        let outlet = Arc::new(ToVolunteer {
            legs: self.plane.legs.clone(),
            volunteer,
        });
        let drops = Arc::new(VpnCarrierDrops::default());
        let (vpn_tx, vpn) = vpn_channel(tid, &outlet, vpn_mtu);
        let inbound = EndInbound {
            quic,
            vpn: vpn_tx,
            drops: drops.clone(),
        };
        let _ = self.plane.endpoints.lock().insert(end, inbound);
        Some(OpenedEnd {
            socket: PeerRelaySocket::new(tid, outlet, rx),
            vpn,
            drops,
        })
    }

    /// The tunnel ended: its frames are no longer this node's, and the end is free again.
    pub(crate) fn close_endpoint(&self, volunteer: u64, tid: u32) {
        self.plane.release_end(TunnelEnd {
            peer: volunteer,
            tid,
        });
    }
}

/// The VPN channel of end `tid` when the route has one (`mtu`): only in a build with the `vpn`
/// feature, which alone compiles it.
fn vpn_channel(
    tid: u32,
    outlet: &Arc<ToVolunteer>,
    mtu: Option<usize>,
) -> (Option<mpsc::Sender<Bytes>>, Option<VpnChannelEnd>) {
    #[cfg(feature = "vpn")]
    if let Some(mtu) = mtu {
        let (tx, end) = VpnChannelEnd::open(tid, outlet.clone(), mtu);
        return (Some(tx), Some(end));
    }
    let _ = (tid, outlet, mtu);
    (None, None)
}

const RELAXED: std::sync::atomic::Ordering = std::sync::atomic::Ordering::Relaxed;
