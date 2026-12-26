//! Which tunnel this session holds an end of towards each peer, from its own reports: the
//! requester's end once a volunteer reports it ready, the target's once it accepted. The pair with
//! that peer reads it to open its route through the tunnel (`link::p2p::volunteer_route`).

use std::collections::HashMap;

use citadel_io::tokio::sync::watch;
use citadel_io::Mutex;
use citadel_types::proto::PathClasses;

use super::driver::VolunteerReport;

/// One end of a tunnel towards a peer. The requester learns the route's MTU from the volunteer;
/// the target learns the classes the volunteer granted. Each tells the other what it learnt.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct TunnelNotice {
    pub(crate) forwarder: u64,
    pub(crate) tid: u32,
    pub(crate) mtu: Option<u16>,
    pub(crate) classes: Option<PathClasses>,
}

/// The latest tunnel end towards each peer.
#[derive(Default)]
pub(crate) struct TunnelNotices(Mutex<HashMap<u64, watch::Sender<Option<TunnelNotice>>>>);

impl TunnelNotices {
    pub(crate) fn subscribe(&self, peer: u64) -> watch::Receiver<Option<TunnelNotice>> {
        self.slot(peer).subscribe()
    }

    /// Takes the tunnel end `report` names, if it names one.
    pub(crate) fn note(&self, report: &VolunteerReport) {
        let (peer, notice) = match report {
            VolunteerReport::Ready(r) => (
                r.target,
                TunnelNotice {
                    forwarder: r.forwarder,
                    tid: r.tid,
                    mtu: Some(r.mtu),
                    classes: None,
                },
            ),
            VolunteerReport::Accepted(a) => (
                a.requester,
                TunnelNotice {
                    forwarder: a.forwarder,
                    tid: a.tid,
                    mtu: None,
                    classes: Some(a.classes),
                },
            ),
            _ => return,
        };
        let _ = self.slot(peer).send_replace(Some(notice));
    }

    fn slot(&self, peer: u64) -> watch::Sender<Option<TunnelNotice>> {
        self.0
            .lock()
            .entry(peer)
            .or_insert_with(|| watch::channel(None).0)
            .clone()
    }
}

#[cfg(test)]
#[path = "hub_tunnels_tests.rs"]
mod tests;
