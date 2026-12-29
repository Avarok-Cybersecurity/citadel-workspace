use super::*;
use citadel_sdk::vpn::citadel_vpn::WORD_GOOD_FOR;
use std::time::Duration;

const NODE: u64 = 7;
const ALICE: u64 = 11;

fn whose(cid: u64, device: u8) -> Whose {
    Whose {
        cid,
        user_id: format!("user{cid}"),
        device: [device; 16],
    }
}

fn says(round: u64, nodes: &[u64]) -> AccountSays {
    AccountSays {
        round,
        confirm_me_to: nodes.iter().copied().collect(),
        offered_in: vec![],
    }
}

/// NODE offers on link 1; Alice's one device is link 2.
fn both(now: Instant) -> Confirmations {
    let mut all = Confirmations::default();
    all.opened(1, whose(NODE, 1));
    let _ = all.heard(1, Some(&says(1, &[])), true, now);
    all.opened(2, whose(ALICE, 2));
    all
}

fn told(all: &Confirmations) -> BTreeMap<u64, Option<String>> {
    all.to_tell(1).expect("it spoke").asked
}

fn alice(asks: bool) -> BTreeMap<u64, Option<String>> {
    [(ALICE, asks.then(|| "user11".to_string()))].into()
}

#[test]
fn server_tells_only_after_the_member_asked() {
    let now = Instant::now();
    let mut all = both(now);
    assert_eq!(told(&all), BTreeMap::new());
    let news = all.heard(2, Some(&says(1, &[NODE])), false, now);
    assert_eq!(news, [NODE].into());
    assert_eq!(all.offering(NODE), vec![1]);
    assert_eq!(told(&all), alice(true));
}

/// What a computer names itself is an ask of its own and tells it of nobody.
#[test]
fn question_about_one_who_did_not_ask_is_silence() {
    let now = Instant::now();
    let mut all = both(now);
    let _ = all.heard(1, Some(&says(2, &[ALICE, 4242])), true, now);
    assert_eq!(told(&all), BTreeMap::new(), "known and unknown alike");
}

#[test]
fn a_computer_that_does_not_offer_is_told_of_nobody() {
    let now = Instant::now();
    let mut all = both(now);
    let _ = all.heard(2, Some(&says(1, &[NODE])), false, now);
    let _ = all.heard(1, Some(&says(2, &[])), false, now);
    assert!(all.offering(NODE).is_empty());
    assert_eq!(told(&all), BTreeMap::new());
}

#[test]
fn leaving_a_computer_out_withdraws_at_once() {
    let now = Instant::now();
    let mut all = both(now);
    let _ = all.heard(2, Some(&says(1, &[NODE])), false, now);
    assert_eq!(all.heard(2, Some(&says(2, &[])), false, now), [NODE].into());
    assert_eq!(told(&all), alice(false));
    let _ = all.heard(2, Some(&says(3, &[NODE])), false, now);
    assert_eq!(told(&all), alice(true));
    assert_eq!(
        all.heard(2, None, false, now),
        [NODE].into(),
        "says nothing"
    );
}

#[test]
fn dropped_session_keeps_ten_minutes() {
    let now = Instant::now();
    let mut all = both(now);
    let _ = all.heard(2, Some(&says(1, &[NODE])), false, now);
    assert!(all.ended(2, now), "kept");
    let before = now + WORD_GOOD_FOR - Duration::from_millis(1);
    assert_eq!(all.lapse(before), BTreeSet::new());
    assert_eq!(told(&all), alice(true));
    assert_eq!(all.lapse(now + WORD_GOOD_FOR), [NODE].into());
    assert_eq!(
        told(&all),
        alice(false),
        "the computer hears that it is over"
    );
    assert_eq!(all.lapse(now + WORD_GOOD_FOR * 2), BTreeSet::new());
    assert!(all.computers().is_empty(), "nothing is kept of it");
}

/// The same device back before the ten minutes are over: what it asks for goes on, what it
/// leaves out is withdrawn, and the drop's end finds nothing.
#[test]
fn reconnect_asks_again() {
    let now = Instant::now();
    let mut all = both(now);
    let _ = all.heard(2, Some(&says(1, &[NODE, 8])), false, now);
    let _ = all.ended(2, now);
    let later = now + Duration::from_secs(300);
    all.opened(3, whose(ALICE, 2));
    assert_eq!(
        all.heard(3, Some(&says(1, &[NODE])), false, later),
        [8].into()
    );
    assert_eq!(told(&all), alice(true));
    assert_eq!(all.lapse(now + WORD_GOOD_FOR), BTreeSet::new());
    assert_eq!(told(&all), alice(true));
}

/// The server has yet to notice that the device's earlier connection is gone: turning off on the
/// new one withdraws all the same.
#[test]
fn a_connection_replaces_the_same_devices_earlier_one() {
    let now = Instant::now();
    let mut all = both(now);
    let _ = all.heard(2, Some(&says(1, &[NODE])), false, now);
    all.opened(3, whose(ALICE, 2));
    let _ = all.heard(3, Some(&says(1, &[NODE])), false, now);
    assert!(!all.ended(2, now), "nothing is the old one's any more");
    assert_eq!(all.heard(3, None, false, now), [NODE].into());
    assert_eq!(told(&all), alice(false));
}

/// Two devices of one account: each withdraws its own ask alone.
#[test]
fn one_device_turning_off_withdraws_nothing_another_asked_for() {
    let now = Instant::now();
    let mut all = both(now);
    let _ = all.heard(2, Some(&says(1, &[NODE])), false, now);
    all.opened(3, whose(ALICE, 3));
    assert_eq!(all.heard(3, None, false, now), BTreeSet::new());
    let same = all.heard(3, Some(&says(1, &[NODE])), false, now);
    assert_eq!(same, BTreeSet::new(), "nothing new to hear");
    assert_eq!(
        all.heard(2, Some(&says(2, &[])), false, now),
        BTreeSet::new()
    );
    assert_eq!(told(&all), alice(true));
    assert_eq!(all.heard(3, Some(&says(2, &[])), false, now), [NODE].into());
    assert_eq!(told(&all), alice(false));
}

#[test]
fn an_account_that_is_gone_is_withdrawn_at_once() {
    let now = Instant::now();
    let mut all = both(now);
    let _ = all.heard(2, Some(&says(1, &[NODE])), false, now);
    let _ = all.ended(2, now);
    let gone = all.end_where(|link| link.whose.cid == ALICE, now);
    assert_eq!(gone, [NODE].into());
    assert_eq!(told(&all), alice(false));
}
