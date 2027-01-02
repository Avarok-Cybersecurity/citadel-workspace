//! What an exit's table says of records (docs/plans/vpn/19-connection-records.md §19.3, §19.4).

use std::time::Duration;

use crate::exit::{CanRecord, ExitTable};
use crate::frame::{Ask, CloseReason, Frame, Grant, RecordsChoice, RefuseReason, Want};
use crate::offer::{sample_offer, Records, RecordsOffer};
use crate::standing::Standing;

const T: Duration = Duration::from_secs(5);
const KEPT: Records = Records::Connections { days: 9 };

fn table(on: bool) -> ExitTable {
    let mut offer = sample_offer();
    offer.records = RecordsOffer { on, days: 9 };
    ExitTable::new(offer, true)
}

fn asks(t: &mut ExitTable, cid: u64, records: RecordsChoice, round: u64) -> Option<Frame> {
    asks_while(t, cid, records, round, CanRecord::Yes)
}

fn asks_while(
    t: &mut ExitTable,
    cid: u64,
    records: RecordsChoice,
    round: u64,
    can: CanRecord,
) -> Option<Frame> {
    let ask = Ask {
        want: Want::Everything,
        records,
        round,
    };
    t.answer(cid, ask, Standing::Served, can, T)
}

fn grant(answer: Option<Frame>) -> Grant {
    match answer {
        Some(Frame::Grant(grant)) => grant,
        other => panic!("not granted: {other:?}"),
    }
}

/// Control: ignore the choice in the `ask`, and both members have the exit's setting.
#[test]
fn a_members_choice_comes_before_the_exits_setting() {
    use RecordsChoice::{Off, On, ServerSetting};
    for on in [true, false] {
        let mut t = table(on);
        let set = if on { KEPT } else { Records::Counts };
        for (cid, choice, says) in [
            (1, ServerSetting, set),
            (2, On, KEPT),
            (3, Off, Records::Counts),
        ] {
            assert_eq!(grant(asks(&mut t, cid, choice, 0)).records, says);
            assert_eq!(t.is_recorded(cid), says == KEPT, "{choice:?} of {on}");
        }
        let mut recorded = t.recorded();
        recorded.sort_unstable();
        assert_eq!(recorded, if on { vec![1, 2] } else { vec![2] });
        t.close(2);
        assert!(!t.is_recorded(2));
    }
}

/// Control: take a late `ask` as the newest, and the member is recorded again.
#[test]
fn an_older_ask_is_answered_with_the_grant_held_and_changes_nothing() {
    let mut t = table(false);
    let on = grant(asks(&mut t, 7, RecordsChoice::On, 4));
    assert_eq!((on.round, on.records), (4, KEPT));
    let off = grant(asks(&mut t, 7, RecordsChoice::Off, 5));
    assert_eq!((off.round, off.records), (5, Records::Counts));
    assert!(off.same_network(&on), "the tunnel is the same");
    assert_eq!(grant(asks(&mut t, 7, RecordsChoice::On, 4)), off);
    assert!(!t.is_recorded(7));
}

/// Another computer of the same account, or one set up anew, counts from the start. Control:
/// keep the round over a join, and it is answered with a grant that is not its own for ever.
#[test]
fn a_new_connection_counts_its_rounds_from_the_start_and_keeps_its_tunnel() {
    let mut t = table(false);
    let _ = grant(asks(&mut t, 7, RecordsChoice::Off, 5));
    t.joined(7);
    assert!(t.is_open(7));
    assert_eq!(grant(asks(&mut t, 7, RecordsChoice::Off, 0)).round, 0);
}

/// Control: refuse everybody while nothing can be written, and the second member is not served.
#[test]
fn while_nothing_can_be_written_only_the_recorded_are_refused() {
    let mut t = table(true);
    let _ = grant(asks(&mut t, 7, RecordsChoice::ServerSetting, 0));
    let refused = asks_while(&mut t, 7, RecordsChoice::ServerSetting, 0, CanRecord::No);
    assert_eq!(refused, Some(Frame::Refuse(RefuseReason::CannotRecord)));
    assert!(!t.is_open(7), "nothing passes until it is granted again");
    let off = asks_while(&mut t, 8, RecordsChoice::Off, 0, CanRecord::No);
    assert_eq!(grant(off).records, Records::Counts);
    let early = asks_while(&mut t, 7, RecordsChoice::On, 1, CanRecord::NotYet);
    assert_eq!(early, None, "it asks again");
}

/// Control: leave a follower its grant while the default turns on, and what it sends is recorded
/// before it heard.
#[test]
fn a_changed_default_touches_only_those_who_follow_it() {
    use RecordsChoice::{Off, On, ServerSetting};
    let mut t = table(false);
    let followed = grant(asks(&mut t, 1, ServerSetting, 3));
    let _ = grant(asks(&mut t, 2, On, 0));
    let _ = grant(asks(&mut t, 3, Off, 0));
    assert_eq!(t.records_by_default(false), vec![], "as it was");

    let close = Frame::Close(CloseReason::RecordsChanged);
    assert_eq!(t.records_by_default(true), vec![(1, close)]);
    assert!(!t.is_open(1), "nothing passes until it asks again");
    assert_eq!(t.recorded(), vec![2]);
    assert!(t.is_open(3));
    let kept = grant(asks(&mut t, 1, ServerSetting, 3));
    assert_eq!(kept.records, KEPT, "its ask is answered by the new default");

    assert_eq!(
        t.records_by_default(false),
        vec![(1, Frame::Grant(followed))]
    );
    assert_eq!(
        t.recorded(),
        vec![2],
        "the follower is open and not recorded"
    );
    assert!(t.is_open(1));
}

/// Control: remember who followed by the connection, and the change passes this member by.
#[test]
fn one_that_came_back_on_another_connection_still_follows() {
    let mut t = table(true);
    let _ = grant(asks(&mut t, 7, RecordsChoice::ServerSetting, 0));
    t.joined(7);
    assert_eq!(t.records_by_default(false).len(), 1);
    assert!(!t.is_recorded(7));
    t.close(7);
    assert_eq!(t.records_by_default(true), vec![]);
}
