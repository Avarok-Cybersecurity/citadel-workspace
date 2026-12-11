//! An upgrade that finds no live connection under a peer the core holds connected: the
//! connection is gone though no loss was heard, so the peer is redialled. One that was for
//! an earlier connection says nothing about the current one.

use super::super::types::{Command, Input};
use super::tests::{core, secs, tick, PEER};
use super::tests_peers::{dials, up, QUIET};
use super::Core;
use citadel_internal_service_types::P2pPathReport;

/// The epoch of the first upgrade due by `to`, ticking a second at a time from `from`.
fn upgrade_epoch(core: &mut Core, from: u64, to: u64) -> (u64, u64) {
    for at in from..to {
        for command in tick(core, at) {
            if let Command::UpgradePath { epoch, .. } = command {
                return (at, epoch);
            }
        }
    }
    panic!("no upgrade was due by {to}");
}

fn no_link(core: &mut Core, at: u64, epoch: u64) -> Vec<Command> {
    core.step(Input::PeerNoLink {
        now: secs(at),
        peer: PEER,
        epoch,
    })
}

fn relayed_and_wanted(core: &mut Core) {
    core.step(Input::Interest {
        peer: PEER,
        until: secs(100_000),
    });
    up(core, 1, P2pPathReport::ServerRelay);
}

#[test]
fn a_connected_peer_with_no_live_connection_is_redialled() {
    let mut core = core(QUIET);
    relayed_and_wanted(&mut core);
    let (at, epoch) = upgrade_epoch(&mut core, 2, 60);
    let told = no_link(&mut core, at, epoch);
    let redialled = dials(&told)
        + (at + 1..at + 60)
            .map(|t| dials(&tick(&mut core, t)))
            .sum::<usize>();
    assert_eq!(
        redialled, 1,
        "the peer stayed connected with nothing under it"
    );
}

#[test]
fn a_refusal_for_an_earlier_connection_leaves_the_current_one() {
    let mut core = core(QUIET);
    relayed_and_wanted(&mut core);
    let (at, epoch) = upgrade_epoch(&mut core, 2, 60);
    // Before the refusal comes back, the peer is lost and back on a new connection (the
    // peer's own dial, accepted).
    core.step(Input::PeerLost {
        now: secs(at),
        peer: PEER,
        link: None,
    });
    up(&mut core, at + 1, P2pPathReport::ServerRelay);
    let told = no_link(&mut core, at + 1, epoch);
    let redialled = dials(&told)
        + (at + 2..at + 60)
            .map(|t| dials(&tick(&mut core, t)))
            .sum::<usize>();
    assert_eq!(
        redialled, 0,
        "the new connection was dropped for the old one's refusal"
    );
}
