use super::*;
use citadel_sdk::prelude::AccountSigningKey;

fn joining() -> Pairing {
    let device = JoiningDevice::new(AccountSigningKey::from_seed([3; 32]), None, 100).unwrap();
    let offer_digest = device.code().offer_digest;
    Pairing {
        step: Step::JoinOffered(device),
        label: "phone".into(),
        offer_digest,
        sign_in_window: None,
    }
}

const WINDOW: Uuid = Uuid::from_u128(1);
const OTHER: Uuid = Uuid::from_u128(2);

/// Control: drop the owner check in `take` → another window advances the pairing.
#[test]
fn only_the_window_that_began_a_pairing_can_advance_it() {
    let pairings = Pairings::default();
    let id = pairings.start(WINDOW, joining(), 100).unwrap();
    assert!(pairings.take(id, OTHER, 101).is_err());
    assert!(pairings.take(id, WINDOW, 101).is_ok());
}

#[test]
fn a_taken_pairing_is_gone_until_put_back() {
    let pairings = Pairings::default();
    let id = pairings.start(WINDOW, joining(), 100).unwrap();
    let (pairing, started) = pairings.take(id, WINDOW, 101).unwrap();
    assert!(pairings.take(id, WINDOW, 101).is_err());
    pairings.put(id, WINDOW, pairing, started);
    assert!(pairings.take(id, WINDOW, 102).is_ok());
}

/// Control: compare against `started_s + 1` in `live` → a stale pairing advances.
#[test]
fn a_pairing_older_than_an_offer_lives_is_over() {
    let pairings = Pairings::default();
    let id = pairings.start(WINDOW, joining(), 100).unwrap();
    assert!(pairings
        .take(id, WINDOW, 100 + OFFER_LIFETIME_S + 1)
        .is_err());
}

#[test]
fn pairings_are_bounded() {
    let pairings = Pairings::default();
    for _ in 0..MAX_PAIRINGS {
        pairings.start(WINDOW, joining(), 100).unwrap();
    }
    assert!(pairings.start(WINDOW, joining(), 100).is_err());
    assert!(pairings
        .start(WINDOW, joining(), 100 + OFFER_LIFETIME_S + 1)
        .is_ok());
}
