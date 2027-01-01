//! What each peer input changes, and the reports and commands it provokes at once. What is
//! merely *due* (probes, dials, upgrades) is `drive`'s; the server link is `link`'s.

use super::super::types::{Cid, Command, DialOutcome, Input, Millis, SupervisorEvent};
use super::Core;
use crate::kernel::reconnect::instance::Instance;
use citadel_internal_service_types::P2pPathReport;

impl Core {
    pub(super) fn handle(&mut self, input: Input, now: Millis) -> Vec<Command> {
        match input {
            Input::Tick { .. } => self.settle(now),
            Input::NetworkChanged { change, .. } => return self.network_changed(change),
            Input::ServerProbe { outcome, .. } => return self.probed(outcome),
            Input::ServerLink { state, .. } => return self.link_changed(state, now),
            Input::ForceFailed { .. } => return self.force_failed(now),
            Input::PeerLost { peer, link, .. } => self.lost_link(peer, link, now),
            Input::PeerRedialling { peer, link, .. } => return self.redialling(peer, link, now),
            Input::PeerReleased { peer, .. } => self.released(peer, now),
            Input::PeerUp {
                peer, path, link, ..
            } => return self.up_link(peer, link, path, now),
            Input::PeerNoLink { peer, epoch, .. } => self.no_link(peer, epoch, now),
            Input::PeerReachable { peer, .. } => self.reachable(peer, now),
            Input::PeerPath { peer, path, .. } => return self.path_changed(peer, path, now),
            Input::DialResult { peer, outcome, .. } => return self.dialed(peer, outcome, now),
            Input::Backlog { peer, pending } => self.peer(peer).backlog = pending,
            Input::Interest { peer, until } => {
                let entry = self.peer(peer);
                entry.interest_until =
                    Some(entry.interest_until.map_or(until, |had| had.max(until)));
            }
        }
        Vec::new()
    }

    /// A path that has held for `stable_after` forgets its upgrade backoff (the dial backoff
    /// resets in `lost`, when a stable connection is next lost).
    fn settle(&mut self, now: Millis) {
        let stable = self.policy.stable_after;
        for peer in self.peers.values_mut() {
            let held = peer.connected && peer.since.is_some_and(|since| now.since(since) >= stable);
            if held && peer.path != Some(P2pPathReport::ServerRelay) {
                peer.upgrade.attempts = 0;
            }
        }
    }

    pub(super) fn lost(&mut self, peer: Cid, now: Millis) {
        let (policy, mut rng) = (self.policy, self.rng);
        let entry = self.peer(peer);
        if entry.connected {
            let stable = entry
                .since
                .is_some_and(|since| now.since(since) >= policy.stable_after);
            if stable {
                entry.dial.attempts = 0;
                entry.dial.next_at = now;
            } else {
                entry.back_off_dial(now, policy, &mut rng);
            }
            entry.lost_at = Some(now);
        }
        entry.connected = false;
        entry.link = None;
        entry.path = None;
        entry.since = None;
        entry.dial.in_flight = false;
        self.rng = rng;
    }

    fn released(&mut self, peer: Cid, now: Millis) {
        self.lost(peer, now);
        let entry = self.peer(peer);
        entry.lost_at = None;
        entry.interest_until = None;
    }

    /// The peer can be reached, whatever its dials said before: start its schedule over.
    fn reachable(&mut self, peer: Cid, now: Millis) {
        let entry = self.peer(peer);
        entry.failed_dials = 0;
        entry.dial.attempts = 0;
        if !entry.connected {
            entry.dial.next_at = now;
        }
    }

    pub(super) fn up(
        &mut self,
        peer: Cid,
        link: Option<Instance>,
        path: P2pPathReport,
        now: Millis,
    ) -> Vec<Command> {
        let entry = self.peer(peer);
        entry.connected = true;
        entry.link = link;
        entry.epoch = entry.epoch.wrapping_add(1);
        entry.since = Some(now);
        entry.dial.in_flight = false;
        entry.failed_dials = 0;
        // A window told the peer was being dialled, or had degraded, reads that until it is
        // told the peer is back. Answered only for a peer lost while connected, a released
        // peer wanted again (a chat's level change) or a first dial read "Reconnecting…" for
        // good.
        let told = std::mem::replace(&mut entry.dialing_reported, false)
            | std::mem::replace(&mut entry.degraded_reported, false)
            | std::mem::replace(&mut entry.rearm_reported, false);
        let restored = entry.lost_at.take().is_some() | told;
        let left_relay = self.path_changed(peer, path, now);
        if restored {
            vec![Command::Report(SupervisorEvent::PeerRestored {
                peer_cid: peer,
                path,
            })]
        } else {
            left_relay
        }
    }

    /// A peer off the relay whose re-arms were reported is reported restored.
    pub(super) fn path_changed(
        &mut self,
        peer: Cid,
        path: P2pPathReport,
        now: Millis,
    ) -> Vec<Command> {
        let (policy, mut rng) = (self.policy, self.rng);
        let entry = self.peer(peer);
        let was_relay = entry.on_relay();
        entry.path = Some(path);
        if path == P2pPathReport::ServerRelay && !was_relay {
            // Newly on the relay: the SDK's own campaign gets the first chance.
            entry.upgrade.next_at = now.after(rng.delay(
                policy.upgrade_backoff,
                entry.upgrade.attempts,
                policy.jitter_permille,
            ));
            entry.rearm_at = now.after(rng.shorten(policy.relay_rearm, policy.jitter_permille));
            entry.rearms = 0;
        }
        let off_relay = path != P2pPathReport::ServerRelay;
        let restored = off_relay && std::mem::replace(&mut entry.rearm_reported, false);
        self.rng = rng;
        if restored {
            return vec![Command::Report(SupervisorEvent::PeerRestored {
                peer_cid: peer,
                path,
            })];
        }
        Vec::new()
    }

    fn dialed(&mut self, peer: Cid, outcome: DialOutcome, now: Millis) -> Vec<Command> {
        let (policy, mut rng) = (self.policy, self.rng);
        let entry = self.peer(peer);
        entry.dial.in_flight = false;
        entry.answer_owed = false;
        let lost_meanwhile = std::mem::take(&mut entry.lost_while_dialling);
        if outcome == DialOutcome::Connected {
            return self.dial_connected(peer, lost_meanwhile, now);
        }
        if outcome == DialOutcome::InProgress {
            // Wait for the running exchange's PeerUp; look again after the current backoff,
            // unescalated, in case that exchange ends without one.
            let wait = rng.delay(
                policy.dial_backoff,
                entry.dial.attempts,
                policy.jitter_permille,
            );
            entry.dial.next_at = now.after(wait);
            self.rng = rng;
            return Vec::new();
        }
        entry.failed_dials = entry.failed_dials.saturating_add(1);
        let wait = if entry.failed_dials >= policy.unreachable_after {
            rng.delay(
                policy.unreachable_backoff,
                entry.failed_dials - policy.unreachable_after,
                policy.jitter_permille,
            )
        } else {
            rng.delay(
                policy.dial_backoff,
                entry.dial.attempts,
                policy.jitter_permille,
            )
        };
        entry.dial.next_at = now.after(wait);
        entry.dial.attempts = entry.dial.attempts.saturating_add(1);
        let first = !std::mem::replace(&mut entry.degraded_reported, true);
        self.rng = rng;
        if first {
            vec![Command::Report(SupervisorEvent::Degraded {
                peer_cid: peer,
            })]
        } else {
            Vec::new()
        }
    }
}
