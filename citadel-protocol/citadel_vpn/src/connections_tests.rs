use std::time::Duration;

use proptest::prelude::*;

use crate::connection_record::ConnectionRecord;
use crate::connections::{Connections, PerMember, IDLE};
use crate::exit_records::ExitRecords;
use crate::flow::{Flow, Way};

const DAY: u64 = 86_400;
/// Noon of some day.
const NOON: u64 = 20_000 * DAY + DAY / 2;

fn to(port: u16) -> Flow {
    Flow {
        protocol: 6,
        own: "10.77.0.2".parse().unwrap(),
        own_port: 50_000,
        destination: "198.51.100.7".parse().unwrap(),
        port,
    }
}

fn tracker(open: usize, new_per_second: u32) -> Connections {
    Connections::new(PerMember {
        open,
        new_per_second,
    })
    .unwrap()
}

fn at(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

fn out(c: &mut Connections, cid: u64, port: u16, len: usize, secs: u64) -> bool {
    c.carry(cid, to(port), Way::FromMember, len, at(secs))
}

fn ports(records: &[ConnectionRecord]) -> Vec<u16> {
    records.iter().map(|r| r.port).collect()
}

#[test]
fn both_directions_are_one_record_that_ends_when_idle() {
    let mut c = tracker(10, 10);
    assert!(out(&mut c, 7, 443, 100, NOON));
    assert!(c.carry(7, to(443), Way::ToMember, 900, at(NOON + 5)));
    c.sweep(at(NOON + 5 + IDLE.as_secs() - 1));
    assert_eq!(c.take_due(), []);
    c.sweep(at(NOON + 5 + IDLE.as_secs()));
    let expected = ConnectionRecord {
        start: NOON,
        end: NOON + 5,
        member: 7,
        protocol: 6,
        destination: "198.51.100.7".parse().unwrap(),
        port: 443,
        sent: 100,
        received: 900,
    };
    assert_eq!(c.take_due(), [expected]);
    assert_eq!(c.take_due(), [], "each is handed over once");
}

#[test]
fn an_idle_connection_that_speaks_again_is_a_new_record() {
    let mut c = tracker(10, 10);
    assert!(out(&mut c, 7, 443, 1, NOON));
    assert!(out(&mut c, 7, 443, 2, NOON + 500));
    assert_eq!(c.take_due().len(), 1);
    c.end(7);
    assert_eq!(c.take_due()[0].sent, 2);
}

#[test]
fn at_the_cap_the_one_idle_longest_is_written_not_dropped() {
    let mut c = tracker(2, 10);
    assert!(out(&mut c, 7, 1, 1, NOON) && out(&mut c, 7, 2, 1, NOON + 1));
    assert!(out(&mut c, 7, 1, 1, NOON + 2) && out(&mut c, 7, 3, 1, NOON + 3));
    assert_eq!(ports(&c.take_due()), [2]);
    assert!(out(&mut c, 8, 4, 1, NOON + 3), "another member's own cap");
    assert_eq!(c.take_due(), []);
}

#[test]
fn one_open_when_the_day_turns_is_in_both_days_and_costs_no_new_connection() {
    let midnight = 20_001 * DAY;
    for swept in [true, false] {
        let mut c = tracker(10, 2);
        assert!(out(&mut c, 7, 1, 10, midnight - 1) && out(&mut c, 7, 2, 10, midnight - 1));
        if swept {
            c.sweep(at(midnight));
        }
        assert!(out(&mut c, 7, 1, 20, midnight) && out(&mut c, 7, 2, 20, midnight));
        assert!(out(&mut c, 7, 3, 1, midnight) && out(&mut c, 7, 4, 1, midnight));
        let first = c.take_due();
        assert_eq!(first.len(), 2);
        assert!(first.iter().all(|r| r.end == midnight - 1 && r.sent == 10));
        c.end_all();
        let second = c.take_due();
        assert_eq!(second.len(), 4);
        assert!(second.iter().all(|r| r.start == midnight));
    }
}

#[test]
fn nobody_opens_more_in_a_second_than_the_exit_allows() {
    let mut c = tracker(100, 3);
    let opened = (1..=50).filter(|p| out(&mut c, 7, *p, 1, NOON)).count();
    assert_eq!(opened, 3);
    assert!(out(&mut c, 7, 1, 1, NOON), "one already open goes on");
    assert!(out(&mut c, 8, 1, 1, NOON), "and so does another member");
    assert!(out(&mut c, 7, 60, 1, NOON + 1), "and the next second");
    c.end(7);
    assert_eq!(c.take_due().len(), 4, "what was refused is in no record");
}

/// A member may end its tunnel, or its records, as often as it likes. Control: forget the count
/// with the member's connections.
#[test]
fn ending_and_beginning_again_opens_no_more_in_a_second() {
    let mut c = tracker(100, 3);
    let mut opened = 0;
    for port in 1..=50 {
        opened += usize::from(out(&mut c, 7, port, 1, NOON));
        c.end(7);
        c.sweep(at(NOON));
    }
    assert_eq!((opened, c.take_due().len()), (3, 3));
}

#[test]
fn a_limit_of_nothing_is_refused() {
    for (open, new_per_second) in [(0, 1), (1, 0)] {
        let limits = PerMember {
            open,
            new_per_second,
        };
        assert!(Connections::new(limits).is_none());
    }
}

proptest! {
    /// Whatever crosses and whenever: a member's records of a day add up to that day's bytes, no
    /// record spans two days or a silence, and none is empty.
    #[test]
    fn the_records_of_a_day_add_up_to_its_bytes(
        steps in proptest::collection::vec(
            (0u64..30_000, 1u64..3, 1u16..6, 1usize..1_500, any::<bool>(), any::<bool>()), 1..80)
    ) {
        let mut c = tracker(3, 4);
        let mut totals = ExitRecords::new(365).unwrap();
        let mut now = NOON;
        let mut records = Vec::new();
        for (later, cid, port, len, from_member, sweep) in steps {
            // Mostly a packet train, at times a silence.
            now += if later < 25_000 { later / 5_000 } else { later };
            let way = if from_member { Way::FromMember } else { Way::ToMember };
            if c.carry(cid, to(port), way, len, at(now)) {
                totals.count(cid, len, at(now));
            }
            if sweep {
                c.sweep(at(now));
                records.extend(c.take_due());
            }
        }
        c.end_all();
        records.extend(c.take_due());
        for r in &records {
            prop_assert!(r.start <= r.end && r.end / DAY == r.day());
            prop_assert!(r.sent + r.received > 0);
        }
        let sum = |day, cid| records.iter()
            .filter(|r| r.day() == day && r.member == cid)
            .map(|r| r.sent + r.received)
            .sum::<u64>();
        for day in NOON / DAY..=now / DAY {
            for cid in 1..3 {
                prop_assert_eq!(sum(day, cid), totals.bytes(cid, day));
            }
        }
    }
}
