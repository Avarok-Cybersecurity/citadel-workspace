use super::*;
use RankedPath::*;
use StageOrder::*;

fn ranking(reliable: [RankedPath; 5], unreliable: [RankedPath; 5]) -> PathRanking {
    PathRanking::new(&reliable, &unreliable).unwrap()
}

#[test]
fn the_owner_ranking_asks_media_relay_first_and_messaging_direct_first() {
    let asked = StageOrders::requested_by(&PathRanking::OWNER_DEFAULT);
    assert_eq!(asked.of(TrafficClass::Reliable), DirectFirst);
    assert_eq!(asked.of(TrafficClass::Unreliable), RelayFirst);
}

#[test]
fn a_class_asks_relay_first_when_either_relay_stands_above_direct() {
    let direct_last_but_one = [CloudflareTurn, Volunteer, Direct, OwnedRelay, ServerRelay];
    let direct_on_top = [Direct, OwnedRelay, CloudflareTurn, Volunteer, ServerRelay];
    let asked = StageOrders::requested_by(&ranking(direct_last_but_one, direct_on_top));
    assert_eq!(asked.reliable, RelayFirst, "Cloudflare above Direct counts");
    // Control: Direct above both relays asks Direct first.
    assert_eq!(asked.unreliable, DirectFirst);
}

#[test]
fn a_pair_runs_relay_first_only_when_both_ends_ask() {
    let relay = StageOrders {
        reliable: RelayFirst,
        unreliable: RelayFirst,
    };
    let direct = StageOrders {
        reliable: DirectFirst,
        unreliable: DirectFirst,
    };
    let mixed = StageOrders {
        reliable: DirectFirst,
        unreliable: RelayFirst,
    };
    assert_eq!(StageOrders::agree(relay, relay), relay);
    assert_eq!(StageOrders::agree(relay, direct), direct);
    assert_eq!(StageOrders::agree(relay, mixed), mixed);
    for (a, b) in [(relay, direct), (relay, mixed), (mixed, direct)] {
        assert_eq!(
            StageOrders::agree(a, b),
            StageOrders::agree(b, a),
            "both ends compute the same order"
        );
    }
}

#[test]
fn the_encoding_round_trips_and_refuses_what_it_does_not_know() {
    for reliable in [DirectFirst, RelayFirst] {
        for unreliable in [DirectFirst, RelayFirst] {
            let orders = StageOrders {
                reliable,
                unreliable,
            };
            assert_eq!(StageOrders::decode(orders.encode()), Some(orders));
        }
    }
    assert_eq!(StageOrders::decode([2, 0]), None, "another encoding");
    assert_eq!(StageOrders::decode([1, 0b100]), None, "an unknown bit");
}
