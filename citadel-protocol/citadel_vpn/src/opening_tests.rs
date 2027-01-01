use std::time::Duration;

use crate::frame::{Ask, CloseReason, Frame, Grant, RecordsChoice, RefuseReason, Want};
use crate::offer::Records;
use crate::opening::*;
use crate::wish::Wish;

const T: Duration = Duration::from_secs(1);
const KEPT: Records = Records::Connections { days: 7 };

fn grant(round: u64, records: Records) -> Grant {
    Grant {
        v4: Some(("10.0.0.2".parse().unwrap(), 24)),
        v6: None,
        resolvers: vec![],
        routes: vec![],
        mtu: 1280,
        round,
        records,
    }
}

fn counts(round: u64) -> Frame {
    Frame::Grant(grant(round, Records::Counts))
}

fn wish(records: RecordsChoice, round: u64) -> Wish {
    Wish {
        ask: Ask {
            want: Want::Everything,
            records,
            round,
        },
        agreed: Some(7),
    }
}

const SET: RecordsChoice = RecordsChoice::ServerSetting;

#[test]
fn asks_every_half_second_until_granted_then_every_twenty() {
    let mut o = Opening::new(wish(SET, 3), T);
    assert_eq!(o.poll(T), Some(Frame::Ask(wish(SET, 3).ask)));
    assert_eq!(o.poll(T + Duration::from_millis(499)), None);
    assert!(o.poll(T + ASK_RETRY).is_some());
    let first = o.on_frame(&counts(3), T + ASK_RETRY);
    assert_eq!(
        first,
        Some(OpeningEvent::Granted(grant(3, Records::Counts)))
    );
    assert_eq!(o.on_frame(&counts(3), T + ASK_RETRY), None);
    assert_eq!(o.poll(T + ASK_RETRY * 2), None);
    assert!(o.poll(T + ASK_RETRY + KEEP_ALIVE).is_some());
}

#[test]
fn a_changed_network_is_reported_and_a_refusal_stops_asking() {
    let mut o = Opening::new(wish(SET, 0), T);
    let _ = o.on_frame(&counts(0), T);
    let other = Grant {
        mtu: 1200,
        ..grant(0, Records::Counts)
    };
    let event = o.on_frame(&Frame::Grant(other.clone()), T);
    assert_eq!(event, Some(OpeningEvent::Granted(other)));
    let r = Frame::Refuse(RefuseReason::NotOffered);
    assert_eq!(
        o.on_frame(&r, T),
        Some(OpeningEvent::Refused(RefuseReason::NotOffered))
    );
    assert_eq!(o.poll(T + KEEP_ALIVE * 2), None);
    assert_eq!(o.next_due(), None);
}

#[test]
fn nothing_moves_a_closed_opening() {
    let mut o = Opening::new(wish(SET, 0), T);
    let _ = o.on_frame(&Frame::Close(CloseReason::Stopped), T);
    assert_eq!(o.on_frame(&counts(0), T), None);
    assert_eq!(o.poll(T), None);
}

/// Control: let `may_send` say yes while the change is unanswered.
#[test]
fn after_off_nothing_is_sent_before_a_grant_of_that_round_confirms_it() {
    let mut o = Opening::resume(wish(RecordsChoice::On, 1), grant(1, KEPT), T);
    assert!(o.may_send());
    assert_eq!(o.poll(T), None, "it was answered just now");
    o.change(wish(RecordsChoice::Off, 2), T);
    assert_eq!(
        o.poll(T),
        Some(Frame::Ask(wish(RecordsChoice::Off, 2).ask)),
        "asked at once"
    );
    assert!(!o.may_send());
    assert_eq!(o.on_frame(&counts(1), T), None, "another round's grant");
    assert!(!o.may_send());
    let confirmed = o.on_frame(&counts(2), T);
    assert_eq!(confirmed, Some(OpeningEvent::Records(Records::Counts)));
    assert!(o.may_send());
}

/// The exit may record already under an `ask` whose grant is on its way. Control: judge by the
/// grant held alone.
#[test]
fn off_right_after_on_waits_too_though_the_grant_held_says_counts() {
    let held = grant(0, Records::Counts);
    let mut o = Opening::resume(wish(SET, 0), held, T);
    o.change(wish(RecordsChoice::On, 1), T);
    assert!(o.may_send(), "agreed to");
    o.change(wish(RecordsChoice::Off, 2), T);
    assert!(!o.may_send());
}

#[test]
fn a_change_made_between_the_grant_and_the_tunnel_is_asked_for_at_once() {
    let mut o = Opening::resume(wish(RecordsChoice::Off, 2), grant(1, KEPT), T);
    assert!(!o.may_send());
    assert!(o.poll(T).is_some());
}

/// Control: take any grant of the own round.
#[test]
fn a_grant_that_keeps_more_than_agreed_is_never_used() {
    let longer = Records::Connections { days: 8 };
    for (choice, says) in [(SET, longer), (RecordsChoice::Off, KEPT)] {
        let mut o = Opening::new(wish(choice, 0), T);
        let event = o.on_frame(&Frame::Grant(grant(0, says)), T);
        assert_eq!(event, Some(OpeningEvent::KeepsMore(says)));
        assert!(!o.may_send());
        assert_eq!(o.on_frame(&counts(0), T), None, "it is over");
    }
}

#[test]
fn an_exit_that_never_confirms_a_change_is_silent_after_a_minute() {
    let mut o = Opening::resume(wish(SET, 0), grant(0, Records::Counts), T);
    assert!(!o.is_silent(T + SILENT_AFTER * 9), "nothing was asked");
    o.change(wish(RecordsChoice::Off, 1), T);
    assert!(!o.is_silent(T + SILENT_AFTER - ASK_RETRY));
    assert!(o.is_silent(T + SILENT_AFTER));
}
