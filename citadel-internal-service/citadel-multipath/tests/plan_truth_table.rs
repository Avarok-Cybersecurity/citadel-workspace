//! One test per row of the routing table in part 2.6, each row expanded over
//! every value its "any" columns stand for.

use citadel_multipath::{plan, Instant, LinkHealth, Plan, Presence};

const UP: LinkHealth = LinkHealth::Up { rtt_ms: 12 };
const DEGRADED: LinkHealth = LinkHealth::Degraded;
const DOWN: LinkHealth = LinkHealth::Down { since: Instant(7) };
const PRESENCES: [Presence; 2] = [Presence::Online, Presence::Offline];
const SERVERS: [LinkHealth; 3] = [UP, DEGRADED, DOWN];

#[test]
fn row_1_an_up_peer_path_is_always_direct() {
    for server in SERVERS {
        for presence in PRESENCES {
            assert_eq!(
                plan(Some(UP), server, presence),
                Plan::Direct,
                "{server:?} {presence:?}"
            );
        }
    }
}

#[test]
fn row_2_no_usable_peer_path_and_an_online_device_relays() {
    for peer in [None, Some(DOWN), Some(DEGRADED)] {
        assert_eq!(plan(peer, UP, Presence::Online), Plan::Forward, "{peer:?}");
    }
}

#[test]
fn row_3_no_usable_peer_path_and_an_offline_device_goes_to_the_mailbox() {
    for peer in [None, Some(DOWN), Some(DEGRADED)] {
        assert_eq!(plan(peer, UP, Presence::Offline), Plan::Mailbox, "{peer:?}");
    }
}

#[test]
fn row_4_no_peer_path_and_no_server_holds() {
    for peer in [None, Some(DOWN)] {
        for presence in PRESENCES {
            assert_eq!(
                plan(peer, DOWN, presence),
                Plan::Hold,
                "{peer:?} {presence:?}"
            );
        }
    }
}

#[test]
fn row_5_a_degraded_peer_path_with_no_server_is_still_tried_directly() {
    for presence in PRESENCES {
        assert_eq!(
            plan(Some(DEGRADED), DOWN, presence),
            Plan::Direct,
            "{presence:?}"
        );
    }
}

/// Not a row of the table: the table names only Up and Down for the server.
/// A degraded server still carries traffic, so it is used like an up one.
#[test]
fn a_degraded_server_is_used_like_an_up_one() {
    for peer in [None, Some(DOWN), Some(DEGRADED)] {
        assert_eq!(plan(peer, DEGRADED, Presence::Online), Plan::Forward);
        assert_eq!(plan(peer, DEGRADED, Presence::Offline), Plan::Mailbox);
    }
}
