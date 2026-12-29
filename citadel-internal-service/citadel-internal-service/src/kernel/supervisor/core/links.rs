//! Which connection each peer input is about. A connection's own reports (`PeerUp`,
//! `PeerLost`) and a dial's answer reach the core over different channels, in either order, so
//! an answer can describe a connection that has already ended. Each connection the SDK names
//! is remembered once it ends, and nothing about it afterwards can make the peer connected.

use super::super::types::{Cid, Command, Millis, SupervisorEvent};
use super::Core;
use crate::kernel::reconnect::instance::Instance;
use citadel_internal_service_types::P2pPathReport;

impl Core {
    /// `link` ended. The peer is lost whether or not the core heard it come up: a connection
    /// that ends before its `PeerUp` (or its dial's answer) is still a connection gone.
    pub(super) fn lost_link(&mut self, peer: Cid, link: Option<Instance>, now: Millis) {
        let entry = self.peer(peer);
        if let Some(link) = link {
            entry.remember_ended(link);
        }
        let heard_up = entry.connected;
        let dialling = entry.dial.in_flight;
        entry.lost_while_dialling |= entry.answer_owed;
        self.lost(peer, now);
        if !heard_up {
            let (policy, mut rng) = (self.policy, self.rng);
            let entry = self.peer(peer);
            entry.back_off_dial(now, policy, &mut rng);
            entry.lost_at = Some(now);
            // The dial that opened it, if one did, is still to answer: one dial at a time.
            entry.dial.in_flight = dialling;
            self.rng = rng;
        }
    }

    /// `link` ended for a dial the agent has already begun: that dial counts as the supervisor's
    /// own, so none is made beside it and its failure is followed by the next one.
    pub(super) fn redialling(
        &mut self,
        peer: Cid,
        link: Option<Instance>,
        now: Millis,
    ) -> Vec<Command> {
        self.lost_link(peer, link, now);
        let entry = self.peer(peer);
        entry.dial.in_flight = true;
        entry.answer_owed = true;
        entry.lost_while_dialling = false;
        if std::mem::replace(&mut entry.dialing_reported, true) {
            return Vec::new();
        }
        vec![Command::Report(SupervisorEvent::PeerDialing {
            peer_cid: peer,
        })]
    }

    /// `link` came up. One already ended is not up, whatever order the reports came in; one
    /// the core already holds only moves its path.
    pub(super) fn up_link(
        &mut self,
        peer: Cid,
        link: Option<Instance>,
        path: P2pPathReport,
        now: Millis,
    ) -> Vec<Command> {
        let entry = self.peer(peer);
        if link.is_some_and(|link| entry.has_ended(link)) {
            return Vec::new();
        }
        let named = entry.connected && entry.link.is_none() && link.is_some();
        let same = entry.connected && link.is_some() && entry.link == link;
        if named || same {
            // The dial's answer already brought it up, unnamed; this is its name.
            if named {
                entry.link = link;
                entry.epoch = entry.epoch.wrapping_add(1);
            }
            return self.path_changed(peer, path, now);
        }
        self.up(peer, link, path, now)
    }

    /// The dial reported a connection. A connection that ended while the dial was out may be
    /// the one it reports, so the answer is evidence of nothing: the loss already scheduled
    /// the redial, and the connection's own `PeerUp` is what brings a live one up.
    pub(super) fn dial_connected(
        &mut self,
        peer: Cid,
        lost_meanwhile: bool,
        now: Millis,
    ) -> Vec<Command> {
        let entry = self.peer(peer);
        if entry.connected || lost_meanwhile {
            return Vec::new();
        }
        // The path report that refines this may arrive after the dial's own answer; until
        // it does, a connection the SDK delivers is on the server relay.
        self.up(peer, None, P2pPathReport::ServerRelay, now)
    }

    /// A path command for the connection the core knew as `epoch` found no live connection to
    /// the peer: that connection is gone, though no loss was heard. A later connection is not.
    pub(super) fn no_link(&mut self, peer: Cid, epoch: u64, now: Millis) {
        let entry = self.peer(peer);
        if !entry.connected || entry.epoch != epoch {
            return;
        }
        let link = entry.link;
        self.lost_link(peer, link, now);
    }
}
