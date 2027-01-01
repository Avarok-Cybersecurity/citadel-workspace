use super::*;
use VpnRecordsChoice::{Off, On, ServerSetting};

const fn states(on: bool, days: u16) -> RecordsOffer {
    RecordsOffer { on, days }
}

#[test]
fn a_server_that_would_record_is_due_an_agreement_to_its_days() {
    let mine = MyRecords::default();
    assert_eq!(mine.due(7, states(false, 30)), None);
    assert_eq!(mine.due(7, states(true, 30)), Some(30));
    let agreed = mine.agree(7, 30);
    assert_eq!(agreed.due(7, states(true, 30)), None);
    assert_eq!(agreed.due(7, states(true, 31)), Some(31), "longer");
    assert_eq!(agreed.due(8, states(true, 30)), Some(30), "another server");
    let on = MyRecords::default().choose(On);
    assert_eq!(on.due(7, states(false, 30)), Some(30));
    assert_eq!(on.choose(Off).due(7, states(true, 30)), None);
}

/// Control: take the newer days in `follow`, and an agreement rises by itself.
#[test]
fn an_agreement_follows_a_server_down_and_never_up() {
    let agreed = MyRecords::default().agree(7, 30).agree(8, 30);
    let fewer = agreed.clone().follow([(7, states(true, 7))]);
    assert_eq!(fewer.due(7, states(true, 8)), Some(8));
    assert_eq!(fewer.due(8, states(true, 30)), None, "another's stays");
    let longer = fewer.follow([(7, states(true, 90))]);
    assert_eq!(longer.due(7, states(true, 8)), Some(8));
    let none = agreed.follow([(7, states(false, 30))]);
    assert_eq!(none.due(7, states(true, 1)), Some(1));
}

/// Control: keep the agreements in `choose`, or the round.
#[test]
fn off_clears_every_agreement_and_each_change_has_a_round_of_its_own() {
    let mine = MyRecords::default().agree(7, 30);
    let want = Want::Everything;
    assert_eq!(mine.wish(7, want).ask.round, 0);
    assert!(mine.wish(7, want).allows(Records::Connections { days: 30 }));
    let off = mine.choose(Off);
    assert_eq!(off.wish(7, want).ask.round, 1);
    let again = off.clone().choose(Off);
    assert_eq!(again, off, "the same choice again is no change");
    let back = off.choose(ServerSetting);
    let wish = back.wish(7, want);
    assert_eq!((wish.ask.round, wish.agreed), (2, None));
    assert!(!wish.allows(Records::Connections { days: 1 }));
}
