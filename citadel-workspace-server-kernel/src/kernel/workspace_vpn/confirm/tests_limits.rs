use super::limits::{NEW_IN_WINDOW, WINDOW};
use super::*;
use citadel_sdk::vpn::citadel_vpn::Word;

const NODE: u64 = 7;

fn whose(cid: u64) -> Whose {
    Whose {
        cid,
        user_id: format!("user{cid}"),
        device: [0; 16],
    }
}

fn asks(nodes: impl IntoIterator<Item = u64>) -> AccountSays {
    AccountSays {
        round: 5,
        confirm_me_to: nodes.into_iter().collect(),
        offered_in: vec![],
    }
}

fn heard(all: &Confirmations, link: LinkId) -> (u64, usize) {
    let told = all.to_tell(link).expect("it spoke");
    (told.heard, told.asked.len())
}

/// `n` accounts ask for NODE, on links from 1000; NODE offers on link 1.
fn asked_by(n: u64, now: Instant) -> Confirmations {
    let mut all = Confirmations::default();
    all.opened(1, whose(NODE));
    let _ = all.heard(1, Some(&asks([])), true, now);
    for i in 0..n {
        all.opened(1000 + i, whose(1000 + i));
        let _ = all.heard(1000 + i, Some(&asks([NODE])), false, now);
    }
    all
}

#[test]
fn an_account_over_its_limits_is_answered_as_ever_and_counted() {
    let mut now = Instant::now();
    let mut all = Confirmations::default();
    all.opened(1, whose(1));
    let all_at_once = asks(100..100 + MAX_CONFIRMED as u64 + 1);
    let new = all.heard(1, Some(&all_at_once), false, now);
    assert_eq!(new.len(), NEW_IN_WINDOW as usize, "no faster");
    assert_eq!(heard(&all, 1), (5, 0));
    for _ in 0..20 {
        now += WINDOW;
        let _ = all.heard(1, Some(&all_at_once), false, now);
    }
    assert_eq!(all.computers().len(), MAX_CONFIRMED);
    // Another device of the account has no room of its own.
    let device = [2; 16];
    all.opened(2, Whose { device, ..whose(1) });
    now += WINDOW;
    assert!(all.heard(2, Some(&asks([5])), false, now).is_empty());
    assert_eq!(heard(&all, 2), (5, 0));
    let said = all.over_to_say(now).expect("counted");
    assert!(!said.contains("user1"), "{said}");
    assert_eq!(all.over_to_say(now), None, "said once");
}

/// Asking for a computer and letting go of it, over and over, is soon not acted on.
#[test]
fn asking_in_a_loop_stops_reaching_the_computer() {
    let now = Instant::now();
    let mut all = asked_by(0, now);
    all.opened(2, whose(2));
    let mut news = 0;
    for _ in 0..500 {
        news += all.heard(2, Some(&asks([NODE])), false, now).len();
        news += all.heard(2, Some(&asks([])), false, now).len();
    }
    assert_eq!(news, 2 * NEW_IN_WINDOW as usize);
    let later = all.heard(2, Some(&asks([NODE])), false, now + WINDOW);
    assert_eq!(later, [NODE].into(), "asked again, it is acted on");
}

#[test]
fn a_computer_is_told_of_so_many_accounts_and_no_more() {
    let now = Instant::now();
    let mut all = asked_by(MAX_CONFIRMED as u64 + 1, now);
    assert_eq!(heard(&all, 1), (5, MAX_CONFIRMED));
    assert!(all.over_to_say(now).is_some());
}

/// Accounts without the permission keep nobody out of a computer that is full.
#[test]
fn one_told_no_makes_room() {
    let now = Instant::now();
    let mut all = asked_by(MAX_CONFIRMED as u64, now);
    all.told(
        1,
        &[(1000, Word::No), (1001, Word::Yes { in_rooms: false })].into(),
    );
    all.opened(2, whose(2));
    assert_eq!(all.heard(2, Some(&asks([NODE])), false, now), [NODE].into());
    let told = all.to_tell(1).unwrap().asked;
    assert_eq!(told.len(), MAX_CONFIRMED);
    assert!(told.contains_key(&2) && !told.contains_key(&1000));
    assert!(told.contains_key(&1001));
}
