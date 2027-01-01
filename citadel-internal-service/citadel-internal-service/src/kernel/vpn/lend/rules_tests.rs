use super::*;
use citadel_internal_service_types::vpn_offer::VpnOfferLimits;

fn to(people: Vec<u64>, rooms: usize) -> VpnOffer {
    let rooms = (0..rooms).map(|n| n.to_string()).collect();
    VpnOffer {
        enabled: true,
        to: VpnOfferedTo::Chosen { people, rooms },
        ..VpnOffer::unchosen()
    }
}

#[test]
fn an_offer_names_somebody_and_no_more_than_can_be_confirmed() {
    assert_eq!(check(&to(vec![7], 0)), Ok(()));
    assert_eq!(check(&to(vec![], 1)), Ok(()));
    assert_eq!(check(&to(vec![], 0)), Err(VpnOfferRefusal::NobodyChosen));
    assert_eq!(check(&VpnOffer::unchosen()), Ok(()), "turned off");
    assert_eq!(check(&to((0..256).collect(), 0)), Ok(()));
    let max = 256;
    let many = check(&to((0..257).collect(), 0));
    assert_eq!(many, Err(VpnOfferRefusal::TooManyPeople { max }));
    let max = 64;
    assert_eq!(
        check(&to(vec![], 65)),
        Err(VpnOfferRefusal::TooManyRooms { max })
    );
}

#[test]
fn a_limit_is_something_and_one_persons_is_within_all() {
    for (total_kbps, per_person_kbps, good) in [(9, 9, true), (9, 10, false), (9, 0, false)] {
        let mut offer = to(vec![7], 0);
        offer.limits = VpnOfferLimits {
            total_kbps,
            per_person_kbps,
        };
        assert_eq!(
            check(&offer).is_ok(),
            good,
            "{total_kbps} {per_person_kbps}"
        );
    }
}

#[test]
fn the_clients_addresses_are_free_of_every_network_of_the_computer() {
    let tries = std::cell::Cell::new(0u8);
    let random = || {
        tries.set(tries.get() + 1);
        [tries.get(), 7]
    };
    let taken = [
        ("10.1.0.9".parse().unwrap(), 16),
        ("10.2.5.1".parse().unwrap(), 21),
    ];
    let free = pool(&taken, random).unwrap();
    assert_eq!(free, IpNet::new("10.3.4.0".parse().unwrap(), 22).unwrap());
    let all = [("10.0.0.1".parse().unwrap(), 8)];
    assert_eq!(pool(&all, || [1, 2]), None);
}

#[test]
fn the_customers_whole_ipv6_network_is_its_own() {
    let net = |addr: &str, prefix| IpNet::new(addr.parse().unwrap(), prefix).unwrap();
    let own = OwnNetworks::new(&[net("2a02:1:2:3ff::", 64), net("93.184.216.34", 32)]);
    let wide = widened(&own);
    assert!(wide.nets().contains(&net("2a02:1:2:300::", 56)));
    assert!(wide.nets().contains(&net("93.184.216.34", 32)));
}

#[test]
fn a_persons_exit_reaches_no_home_network_and_sends_no_mail() {
    let pool = IpNet::new("10.3.4.0".parse().unwrap(), 22).unwrap();
    let role = role(&to(vec![7], 0), pool, "lena".into());
    assert!(role.rules.block_private_destinations && role.rules.block_outgoing_mail);
    assert_eq!(role.machine, None, "the helper names the devices");
    assert_eq!(role.limit.per_peer, Bound::AtMost(20_000));
}

/// Control: leave the days or the size out of `check`, or the records out of `same_exit`.
#[test]
fn an_offer_states_what_it_keeps_and_the_exit_does_as_it_says() {
    use citadel_internal_service_types::VpnLendRecords;
    let keeps = |on, days, most_mb| VpnOffer {
        records: VpnLendRecords { on, days, most_mb },
        ..to(vec![7], 0)
    };
    for bad in [keeps(false, 0, 1), keeps(true, 366, 1), keeps(true, 1, 0)] {
        assert_eq!(check(&bad), Err(VpnOfferRefusal::BadRecords), "{bad:?}");
    }
    let offer = keeps(true, 365, 2);
    assert_eq!(check(&offer), Ok(()));
    let pool = IpNet::new("10.3.4.0".parse().unwrap(), 22).unwrap();
    let said = |offer: &VpnOffer| role(offer, pool, "lena".into()).records;
    let rule = RecordsRule {
        default: RecordsDefault::On,
        days: 365,
        most_bytes: 2_000_000,
    };
    assert_eq!(said(&offer), rule);
    assert_eq!(said(&keeps(false, 365, 2)).default, RecordsDefault::Off);
    assert!(same_exit(&offer, &offer.clone()));
    for other in [keeps(false, 365, 2), keeps(true, 7, 2), keeps(true, 365, 3)] {
        assert!(!same_exit(&offer, &other), "{other:?}");
    }
}
