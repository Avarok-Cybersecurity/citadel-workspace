//! What is due now: the next probe, the dials, the path upgrades.

use super::super::types::{Command, LinkStatus, Millis, SupervisorEvent};
use super::Core;

impl Core {
    /// The routes are read again a few times after a change, whatever became of the server link:
    /// a heal under way waits for a route too.
    fn recheck_routes(&mut self, now: Millis) -> Vec<Command> {
        if recheck_due(self).is_none_or(|at| at > now) {
            return Vec::new();
        }
        if let Some((_, made)) = &mut self.rechecks {
            *made += 1;
        }
        vec![Command::RebindTransports]
    }

    pub(super) fn drive(&mut self, now: Millis) -> Vec<Command> {
        let mut commands = self.recheck_routes(now);
        if self.link != LinkStatus::Up || self.forcing {
            return commands;
        }
        let armed = *self
            .probe
            .next_at
            .get_or_insert(now.after(self.policy.probe_interval));
        if !self.probe.in_flight && armed <= now {
            self.probe.in_flight = true;
            commands.push(Command::ProbeServer);
        }
        let policy = self.policy;
        let mut rng = self.rng;
        for (&cid, peer) in self.peers.iter_mut() {
            if policy.dial_peers
                && !peer.connected
                && !peer.dial.in_flight
                && peer.wanted(now, policy.redial_window)
                && peer.dial.next_at <= now
            {
                peer.dial.in_flight = true;
                peer.answer_owed = true;
                peer.lost_while_dialling = false;
                if !std::mem::replace(&mut peer.dialing_reported, true) {
                    commands.push(Command::Report(SupervisorEvent::PeerDialing {
                        peer_cid: cid,
                    }));
                }
                commands.push(Command::DialPeer { peer: cid });
            }
            if peer.rearm_due(now).is_some_and(|at| at <= now) {
                if peer.in_use(now) && peer.upgrade.next_at <= now {
                    peer.upgrade.attempts = peer.upgrade.attempts.saturating_add(1);
                    peer.upgrade.next_at = now.after(rng.delay(
                        policy.upgrade_backoff,
                        peer.upgrade.attempts,
                        policy.jitter_permille,
                    ));
                }
                peer.rearm_at = now.after(rng.shorten(policy.relay_rearm, policy.jitter_permille));
                commands.push(Command::UpgradePath {
                    peer: cid,
                    restore_udp: true,
                    epoch: peer.epoch,
                });
                peer.rearms = peer.rearms.saturating_add(1);
                peer.rearm_reported = true;
                let next_at = peer.rearm_due(now).unwrap_or(peer.rearm_at);
                commands.push(Command::Report(SupervisorEvent::PathRetry {
                    peer_cid: cid,
                    attempt: peer.rearms,
                    next_in: next_at.since(now),
                }));
            }
        }
        self.rng = rng;
        commands
    }
}

/// When the next recheck after a change is due, while any is left.
fn recheck_due(core: &Core) -> Option<Millis> {
    let (changed, made) = core.rechecks?;
    let wait = core.policy.route_rechecks.get(made)?;
    Some(changed.after(*wait))
}

pub(super) fn next_wake(core: &Core) -> Option<Millis> {
    let recheck = match core.link {
        LinkStatus::Ended => None,
        _ => recheck_due(core),
    };
    if core.link != LinkStatus::Up || core.forcing {
        return recheck;
    }
    let probe = (!core.probe.in_flight)
        .then_some(core.probe.next_at)
        .flatten();
    let peers = core.peers.values().flat_map(|peer| {
        let dial = (core.policy.dial_peers
            && !peer.connected
            && !peer.dial.in_flight
            && peer.wanted(core.now, core.policy.redial_window))
        .then_some(peer.dial.next_at);
        [dial, peer.rearm_due(core.now)]
    });
    let due = probe.into_iter().chain(recheck);
    due.chain(peers.flatten()).min()
}
