//! Every number the supervisor decides by. Built explicitly by the binary: there is no
//! `Default`, so a caller that forgets a field does not compile and nothing is guessed.

use std::time::Duration;

/// Doubling from `initial` up to `max`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Backoff {
    pub initial: Duration,
    pub max: Duration,
}

impl Backoff {
    /// The wait after `attempts` earlier tries: `initial` doubled that many times, capped.
    pub fn nth(self, attempts: u32) -> Duration {
        self.initial
            .saturating_mul(1u32.checked_shl(attempts).unwrap_or(u32::MAX))
            .min(self.max)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SupervisorPolicy {
    /// How often the server link is probed while it is quiet.
    pub probe_interval: Duration,
    /// How long one probe may take before it counts as missed.
    pub probe_timeout: Duration,
    /// Consecutive missed probes that end the link.
    pub missed_probes: u32,
    /// How long after the OS said the network changed its routes are read again, each once: the
    /// word comes with an address, and the routes that use it may follow later. Reading sends
    /// nothing.
    pub route_rechecks: &'static [Duration],
    pub dial_backoff: Backoff,
    /// Consecutive failed dials to one peer after which it is treated as unreachable, and
    /// redialled by `unreachable_backoff` instead of `dial_backoff`. A dial that fails has
    /// already waited for the peer's answer, so the quick schedule only adds load.
    pub unreachable_after: u32,
    /// The schedule for a peer that has failed `unreachable_after` dials in a row. It starts
    /// over when the peer connects or is heard to be reachable.
    pub unreachable_backoff: Backoff,
    /// How fast a peer on the server relay that is in use (queued messages, an open window)
    /// has its path campaign re-armed.
    pub upgrade_backoff: Backoff,
    /// How often every connected peer still on the server relay has its path campaign
    /// re-armed, in use or not. The SDK parks the campaign after a few tries, and nothing
    /// else would wake it, so without this a peer nobody uses would stay relayed for good.
    pub relay_rearm: Duration,
    /// How long a route must hold before its backoff resets.
    pub stable_after: Duration,
    /// How long after a drop an account's peer is redialled with nothing queued for it and
    /// no window open for it.
    pub redial_window: Duration,
    /// The longest a window's interest in a peer holds without being repeated, whatever it
    /// asked for: a window that is gone cannot pin a peer connected.
    pub interest_ceiling: Duration,
    /// How often the ILM queue depth is read.
    pub backlog_poll: Duration,
    /// Seeds the backoff jitter, so peers do not redial in lockstep.
    pub jitter_seed: u64,
    /// Fraction of a backoff (in thousandths) that jitter may remove.
    pub jitter_permille: u32,
    /// How soon a network watch that ended, or could not be opened, is opened again. It
    /// starts over from `initial` once a watch has stayed open longer than
    /// `watch_loop_window`.
    pub watch_restart: Backoff,
    /// More than this many network-watch restarts within `watch_loop_window` is a restart
    /// loop, alerted once until the restarts thin out again.
    pub watch_loop_restarts: u32,
    pub watch_loop_window: Duration,
    /// Whether this supervisor dials peers. When it does not, windows keep dialling, and the
    /// agent does not declare `supervises_p2p`.
    pub dial_peers: bool,
}

/// What the shipped agent runs. A probe every 15 s with 5 s to answer and two misses means a
/// dead path is noticed within 25 s, against the protocol keep-alive's 45 minutes.
pub const AGENT_SUPERVISOR: SupervisorPolicy = SupervisorPolicy {
    probe_interval: Duration::from_secs(15),
    probe_timeout: Duration::from_secs(5),
    missed_probes: 2,
    // A VPN client installs its routes within a second of its address, a slow one within three.
    route_rechecks: &[
        Duration::from_millis(100),
        Duration::from_millis(300),
        Duration::from_secs(1),
        Duration::from_secs(3),
    ],
    dial_backoff: Backoff {
        initial: Duration::from_secs(1),
        max: Duration::from_secs(30),
    },
    unreachable_after: 3,
    unreachable_backoff: Backoff {
        initial: Duration::from_secs(60),
        max: Duration::from_secs(900),
    },
    upgrade_backoff: Backoff {
        initial: Duration::from_secs(5),
        max: Duration::from_secs(300),
    },
    // 15 minutes: a conservative choice pending the owner's call. Each re-arm is a few
    // packets to the peer, and peers in use are already re-armed far sooner.
    relay_rearm: Duration::from_secs(900),
    stable_after: Duration::from_secs(60),
    redial_window: Duration::from_secs(600),
    interest_ceiling: Duration::from_secs(120),
    backlog_poll: Duration::from_secs(2),
    // The watch-restart numbers are conservative choices pending the owner's call: a dead
    // watch is retried within a second and never left more than a minute, and five restarts
    // in ten minutes is well past anything an ordinary network switch causes.
    watch_restart: Backoff {
        initial: Duration::from_secs(1),
        max: Duration::from_secs(60),
    },
    watch_loop_restarts: 5,
    watch_loop_window: Duration::from_secs(600),
    jitter_seed: 0x9E37_79B9_7F4A_7C15,
    jitter_permille: 250,
    dial_peers: true,
};
