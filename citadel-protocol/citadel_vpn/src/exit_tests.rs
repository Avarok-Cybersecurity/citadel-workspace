use proptest::prelude::*;
use std::net::{IpAddr, Ipv6Addr};
use std::time::Duration;

use crate::exit::*;
use crate::frame::{Ask, Frame, Grant, RecordsChoice, RefuseReason, Want};
use crate::ip::{v4_packet, v6_packet};
use crate::offer::sample_offer;
use crate::standing::Standing;

const T: Duration = Duration::from_secs(5);

/// What `table` answers `cid`, standing so, where records can be written.
fn answer(table: &mut ExitTable, cid: u64, standing: Standing, now: Duration) -> Option<Frame> {
    let ask = asks(RecordsChoice::ServerSetting, 0);
    table.answer(cid, ask, standing, CanRecord::Yes, now)
}

fn asks(records: RecordsChoice, round: u64) -> Ask {
    Ask {
        want: Want::Everything,
        records,
        round,
    }
}

fn granted(table: &mut ExitTable, cid: u64) -> Grant {
    match answer(table, cid, Standing::Served, T) {
        Some(Frame::Grant(g)) => g,
        other => panic!("not granted: {other:?}"),
    }
}

#[test]
fn every_ask_gets_the_same_grant() {
    let mut t = ExitTable::new(sample_offer(), true);
    let a = granted(&mut t, 7);
    assert_eq!(granted(&mut t, 7), a);
    assert_eq!(a.v4.unwrap().0.to_string(), "10.77.0.2");
    assert_eq!(a.v6, Some("fd77::7".parse().unwrap()));
    assert_eq!(granted(&mut t, 8).v4.unwrap().0.to_string(), "10.77.0.3");
}

#[test]
fn refusals_carry_their_reason() {
    let mut t = ExitTable::new(sample_offer(), true);
    assert_eq!(
        answer(&mut t, 1, Standing::NotForYou, T),
        Some(Frame::Refuse(RefuseReason::NotForYou))
    );
    t.stop();
    assert_eq!(
        answer(&mut t, 1, Standing::Served, T),
        Some(Frame::Refuse(RefuseReason::Closing))
    );
}

#[test]
fn an_address_is_held_for_a_day_then_reused() {
    let mut t = ExitTable::new(sample_offer(), true);
    granted(&mut t, 1);
    let later = T + V4_HOLD;
    let Some(Frame::Grant(g)) = answer(&mut t, 2, Standing::Served, later) else {
        panic!()
    };
    assert_eq!(g.v4.unwrap().0.to_string(), "10.77.0.2");
}

#[test]
fn admit_binds_the_source_to_the_sender() {
    let mut t = ExitTable::new(sample_offer(), true);
    let g = granted(&mut t, 7);
    let mine = g.v4.unwrap().0.octets();
    assert_eq!(t.admit(7, &v4_packet(mine, [1, 1, 1, 1], 40)), Ok(()));
    assert_eq!(
        t.admit(7, &v4_packet([10, 77, 0, 99], [1, 1, 1, 1], 40)),
        Err(AdmitRefusal::Spoofed)
    );
    assert_eq!(
        t.admit(8, &v4_packet(mine, [1, 1, 1, 1], 40)),
        Err(AdmitRefusal::NotOpened)
    );
    assert_eq!(
        t.admit(7, &v4_packet(mine, [169, 254, 169, 254], 40)),
        Err(AdmitRefusal::Blocked)
    );
    assert_eq!(t.admit(7, &[0x45; 10]), Err(AdmitRefusal::Malformed));
    // The granted resolver is reachable even where internal destinations are blocked.
    let mut offer = sample_offer();
    offer.resolvers = vec!["10.0.0.53".parse().unwrap()];
    let mut t = ExitTable::new(offer, true);
    let mine = granted(&mut t, 7).v4.unwrap().0.octets();
    assert_eq!(t.admit(7, &v4_packet(mine, [10, 0, 0, 53], 40)), Ok(()));
}

/// An IPv4 address written as an IPv6 one is still where the packet goes.
#[test]
fn an_address_that_carries_another_is_blocked_like_the_one_it_carries() {
    let mut t = ExitTable::new(sample_offer(), true);
    let mine = granted(&mut t, 7).v6.unwrap();
    for to in [
        "::ffff:192.168.0.1",
        "64:ff9b::c0a8:1",
        "2002:c0a8:1::1",
        "2001:0:c0a8:1::1",
    ] {
        let dst: Ipv6Addr = to.parse().unwrap();
        let refused = Err(AdmitRefusal::Blocked);
        assert_eq!(t.admit(7, &v6_packet(mine, dst)), refused, "{to}");
    }
}

#[test]
fn owner_of_answers_only_for_opened_clients() {
    let mut t = ExitTable::new(sample_offer(), true);
    let g = granted(&mut t, 7);
    assert_eq!(t.owner_of(IpAddr::V4(g.v4.unwrap().0)), Some(7));
    assert_eq!(t.owner_of("fd77::7".parse().unwrap()), Some(7));
    assert_eq!(t.owner_of("fd77::8".parse().unwrap()), None);
    assert_eq!(t.owner_of("10.77.0.200".parse().unwrap()), None);
}

proptest! {
    #[test]
    fn v6_admit_holds_for_any_account(cid in any::<u64>(), other in any::<u64>()) {
        prop_assume!(cid != other);
        let mut t = ExitTable::new(sample_offer(), true);
        let g = granted(&mut t, cid);
        let mine = g.v6.unwrap();
        let dst: Ipv6Addr = "2001:4860::8888".parse().unwrap();
        prop_assert_eq!(t.admit(cid, &v6_packet(mine, dst)), Ok(()));
        let theirs = Ipv6Addr::from(u128::from(mine) & !(u64::MAX as u128) | other as u128);
        prop_assert_eq!(t.admit(cid, &v6_packet(theirs, dst)), Err(AdmitRefusal::Spoofed));
        prop_assert_eq!(t.owner_of(IpAddr::V6(mine)), Some(cid));
    }
}

#[test]
fn an_exit_that_opens_private_destinations_opens_no_metadata_address() {
    let mut t = ExitTable::new(sample_offer(), false);
    let own = granted(&mut t, 7);
    let v4 = own.v4.unwrap().0.octets();
    let to = |dst| t.admit(7, &v4_packet(v4, dst, 40));
    assert_eq!(to([192, 168, 1, 1]), Ok(()));
    for metadata in [
        [169, 254, 169, 254],
        [100, 100, 100, 200],
        [168, 63, 129, 16],
    ] {
        assert_eq!(to(metadata), Err(AdmitRefusal::Blocked), "{metadata:?}");
    }
    let six = |dst: &str| t.admit(7, &v6_packet(own.v6.unwrap(), dst.parse().unwrap()));
    assert_eq!(six("fd00:1::1"), Ok(()));
    for metadata in [
        "fd00:ec2::254",
        "fd20:ce::254",
        "fd00:c1::a9fe:a9fe",
        "fd00:a9fe:a9fe::1",
        "fe80::a9fe:a9fe",
        "64:ff9b::a9fe:a9fe",
    ] {
        assert_eq!(six(metadata), Err(AdmitRefusal::Blocked), "{metadata}");
    }
}
