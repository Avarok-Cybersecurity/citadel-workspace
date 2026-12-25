use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};

const NOW: u64 = 1_000_000;
const TTL: u64 = 15_000;

fn lease(holder: LeaseHolder, generation: u64, expires_at_ms: u64) -> WriterLease {
    WriterLease {
        holder,
        generation,
        expires_at_ms,
    }
}

#[test]
fn the_in_page_agent_cannot_start_beside_the_installed_agents_unexpired_lease() {
    let held = lease(InstalledAgent, 3, NOW + 1);
    assert_eq!(claim(Some(held), InPageAgent, NOW, TTL), Err(held));
}

#[test]
fn an_expired_lease_is_claimed_above_it() {
    let lapsed = lease(InstalledAgent, NOW + 3, NOW);
    assert_eq!(
        claim(Some(lapsed), InPageAgent, NOW, TTL),
        Ok(lease(InPageAgent, NOW + 4, NOW + TTL))
    );
}

#[test]
fn a_holder_claims_its_own_lease_again_above_it() {
    let own = lease(InPageAgent, NOW + 8, NOW + 99);
    assert_eq!(
        claim(Some(own), InPageAgent, NOW, TTL),
        Ok(lease(InPageAgent, NOW + 10, NOW + TTL))
    );
}

#[test]
fn the_first_lease_is_from_the_clock() {
    assert_eq!(
        claim(None, InPageAgent, NOW, TTL),
        Ok(lease(InPageAgent, NOW, NOW + TTL))
    );
}

#[test]
fn a_handover_lands_above_both_sides_generations() {
    let browser = lease(InPageAgent, NOW + 10, NOW + 5);
    let agent = lease(InstalledAgent, 4, 0);
    assert_eq!(
        hand_over(Some(agent), Some(browser), InstalledAgent, NOW, TTL),
        lease(InstalledAgent, NOW + 11, NOW + TTL)
    );
    assert_eq!(
        hand_over(Some(browser), Some(agent), InstalledAgent, NOW, TTL).generation,
        NOW + 11
    );
}

/// Two leases taken without knowledge of each other: one answer that never came, two browsers.
#[test]
fn no_two_agents_take_one_generation_and_the_later_is_the_higher() {
    let given = lease(InPageAgent, 6, NOW);
    let taken = hand_over(None, Some(given), InstalledAgent, NOW, TTL);
    let unaware = claim(Some(given), InPageAgent, NOW, TTL).unwrap();
    assert_ne!(
        taken.generation, unaware.generation,
        "in the same millisecond"
    );
    let another_browsers = lease(InPageAgent, 40, 0);
    let later = claim(Some(another_browsers), InPageAgent, NOW + 5, TTL).unwrap();
    assert!(later.generation > taken.generation && later.generation > unaware.generation);
    let sooner = claim(Some(another_browsers), InPageAgent, NOW - 5, TTL).unwrap();
    assert!(sooner.generation < taken.generation);
}

#[test]
fn only_the_holder_renews() {
    let own = lease(InstalledAgent, 2, NOW);
    assert_eq!(
        renew(Some(own), InstalledAgent, NOW, TTL),
        Some(lease(InstalledAgent, 2, NOW + TTL))
    );
    assert_eq!(renew(Some(own), InPageAgent, NOW, TTL), None);
    assert_eq!(renew(None, InstalledAgent, NOW, TTL), None);
}

#[test]
fn a_follower_records_the_writers_lease() {
    let writer = lease(InstalledAgent, 5, NOW + TTL);
    let previous = lease(InstalledAgent, 5, NOW);
    assert_eq!(follow(Some(previous), writer), Ok(writer));
    assert_eq!(follow(None, writer), Ok(writer));
}

#[test]
fn a_newer_lease_is_followed_over_the_followers_own() {
    let own = lease(InPageAgent, 6, NOW + 1);
    let handed_over = lease(InstalledAgent, 7, NOW + TTL);
    assert_eq!(follow(Some(own), handed_over), Ok(handed_over));
}

#[test]
fn the_same_generation_held_by_another_agent_is_two_writers() {
    let own = lease(InPageAgent, 6, NOW + 1);
    let rival = lease(InstalledAgent, 6, NOW + TTL);
    assert_eq!(follow(Some(own), rival), Err(own));
}

#[test]
fn an_older_lease_is_never_followed() {
    let known = lease(InPageAgent, 8, 0);
    let stale = lease(InstalledAgent, 7, NOW + TTL);
    assert_eq!(follow(Some(known), stale), Err(known));
}

#[test]
fn the_writer_writes_under_its_generation_and_nobody_else_writes() {
    assert_eq!(writing_generation(None, InstalledAgent), Some(0));
    let browser = lease(InPageAgent, 4, 0);
    assert_eq!(writing_generation(Some(browser), InPageAgent), Some(4));
    assert_eq!(writing_generation(Some(browser), InstalledAgent), None);
}

#[test]
fn an_asker_neither_ends_the_lease_nor_makes_it_last() {
    assert_eq!(lasting(0), 30_000);
    assert_eq!(lasting(30_000), 30_000);
    assert_eq!(lasting(u64::MAX), 120_000);
}

#[test]
fn a_lease_past_every_number_is_none_of_this_computers() {
    assert!(possible(lease(InPageAgent, NOW + 1_000, 0), NOW));
    assert!(!possible(lease(InPageAgent, u64::MAX, 0), NOW));
    let stuck = lease(InstalledAgent, u64::MAX, 0);
    let _no_panic = hand_over(Some(stuck), None, InPageAgent, NOW, TTL);
}
