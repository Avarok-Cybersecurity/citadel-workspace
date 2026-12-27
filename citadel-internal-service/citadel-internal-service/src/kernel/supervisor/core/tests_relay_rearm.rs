//! No peer is parked on the relay for good: across many seeded input sequences, whenever the
//! server link is up and a peer is connected on the relay, a re-arm is scheduled within the
//! slower of the two cadences, and reaching it re-arms a relayed peer.

use super::super::types::{
    Command, DialOutcome, Input, LinkStatus, Millis, NetworkChange, ProbeOutcome,
};
use super::tests::TEST_POLICY;
use super::Core;
use citadel_internal_service_types::P2pPathReport;
use std::time::Duration;

const SEEDS: u64 = 64;
const STEPS: usize = 150;
const PEERS: [u64; 3] = [11, 12, 13];

/// splitmix64, so every sequence is the same on every run.
struct Seq(u64);

impl Seq {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

fn policy() -> super::super::policy::SupervisorPolicy {
    let mut policy = TEST_POLICY;
    policy.jitter_permille = 250;
    policy
}

fn input(seq: &mut Seq, now: Millis) -> Input {
    let peer = PEERS[seq.below(PEERS.len() as u64) as usize];
    let path = if seq.below(2) == 0 {
        P2pPathReport::ServerRelay
    } else {
        P2pPathReport::Direct
    };
    match seq.below(15) {
        0 | 1 => Input::PeerUp {
            now,
            peer,
            path,
            link: None,
        },
        2 => Input::PeerLost {
            now,
            peer,
            link: None,
        },
        3 => Input::PeerPath { now, peer, path },
        4 => Input::NetworkChanged {
            change: NetworkChange::Lost,
            now,
        },
        5 => Input::ServerProbe {
            now,
            outcome: [
                ProbeOutcome::Ok {
                    rtt: Duration::from_millis(20),
                },
                ProbeOutcome::Timeout,
                ProbeOutcome::Error,
            ][seq.below(3) as usize],
        },
        6 => Input::Interest {
            peer,
            until: now.after(Duration::from_secs(seq.below(600))),
        },
        7 => Input::Backlog {
            peer,
            pending: seq.below(2) as u32,
        },
        8 => Input::ServerLink {
            now,
            state: [LinkStatus::Up, LinkStatus::Reconnecting][seq.below(2) as usize],
        },
        9 => Input::DialResult {
            now,
            peer,
            outcome: [DialOutcome::Connected, DialOutcome::Failed][seq.below(2) as usize],
        },
        10 => Input::ForceFailed { now },
        11 => Input::PeerReleased { now, peer },
        _ => Input::Tick { now },
    }
}

fn relayed_and_up(core: &Core) -> bool {
    core.link == LinkStatus::Up && !core.forcing && core.peers.values().any(|p| p.on_relay())
}

fn replay(history: &[Input]) -> Core {
    let mut core = Core::new(policy(), 1);
    for input in history {
        core.step(*input);
    }
    core
}

/// Ticks a copy forward wake by wake until it re-arms a relayed peer, failing past `bound`.
fn reaches_a_rearm(history: &[Input], bound: Millis, context: &str) {
    let mut core = replay(history);
    for _ in 0..10_000 {
        let wake = core
            .next_wake()
            .unwrap_or_else(|| panic!("no wake: {context}"));
        assert!(
            wake <= bound,
            "next wake {wake:?} past {bound:?}: {context}"
        );
        let now = wake.max(core.now);
        let told = core.step(Input::Tick { now });
        if told
            .iter()
            .any(|c| matches!(c, Command::UpgradePath { .. }))
        {
            return;
        }
    }
    panic!("wakes that never re-arm: {context}");
}

#[test]
fn no_relayed_peer_is_ever_parked_for_good() {
    let policy = policy();
    let slowest = policy.relay_rearm.max(policy.upgrade_backoff.max);
    let mut checked = 0;
    for seed in 0..SEEDS {
        let mut seq = Seq(seed);
        let mut core = Core::new(policy, 1);
        let mut history = Vec::new();
        let mut now = Millis(0);
        for step in 0..STEPS {
            let jump = if seq.below(10) == 0 { 3_000 } else { 120 };
            now = now.after(Duration::from_secs(seq.below(jump)));
            let next = input(&mut seq, now);
            core.step(next);
            history.push(next);
            if !relayed_and_up(&core) {
                continue;
            }
            let context = format!("seed {seed}, step {step}, after {next:?}");
            let bound = core.now.after(slowest);
            let wake = core
                .next_wake()
                .unwrap_or_else(|| panic!("no wake: {context}"));
            assert!(wake <= bound, "wake {wake:?} past {bound:?}: {context}");
            reaches_a_rearm(&history, bound, &context);
            checked += 1;
        }
    }
    assert!(
        checked > 500,
        "too few relayed states were reached: {checked}"
    );
}
