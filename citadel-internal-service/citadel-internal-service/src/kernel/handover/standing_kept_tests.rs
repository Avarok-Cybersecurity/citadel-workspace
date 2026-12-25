//! The standing of an account that was begun again on this device: removing, recovering and
//! registering an account each drop what an earlier one left in the book, and a browser that still
//! has the earlier account has its standing too.

use super::super::super::kernel_side::standings_port;
use super::*;
use crate::kernel::p2p_kex::device_standing_store_for;
use crate::kernel::p2p_kex::standing::{IdentityStanding, Standing};
use crate::kernel::p2p_kex::standings::DeviceStandings;
use citadel_sdk::prelude::BackendType;

async fn with_standings(agent: &mut Agent) -> Arc<DeviceStandings> {
    let store = device_standing_store_for(&BackendType::InMemory).unwrap();
    let standings = DeviceStandings::load(store).await.unwrap();
    agent.side.ports.push(standings_port(standings.clone()));
    standings
}

/// An agent and a browser with the same account and its standing, and then the agent's is another
/// one under the same number, with no standing.
async fn begun_again() -> (Agent, Agent, Arc<DeviceStandings>) {
    let (mut installed, mut browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    let standings = with_standings(&mut installed).await;
    let browsers = with_standings(&mut browser).await;
    installed.has(ALICE, &[1]).await;
    let enrolled = standings.change(ALICE, |_| -> Result<_, String> {
        let standing = IdentityStanding::first_device([0xAB; 16]);
        Ok((Standing::Identity(standing), ()))
    });
    enrolled.await.unwrap();
    installed.takes_the_lease(1).await;
    let (copy, _) = installed.lend(2).await.unwrap();
    let _taken = browser.follows(copy, 3).await.unwrap();
    assert!(browsers.get(ALICE).is_some(), "the browser has it");

    installed.has(ALICE, &[2]).await;
    standings.forget(ALICE).await.unwrap();
    (installed, browser, standings)
}

#[tokio::test]
async fn an_earlier_accounts_standing_does_not_come_back_while_the_agent_runs_the_new_one() {
    let (installed, browser, standings) = begun_again().await;
    let given = browser.went_on(ALICE).await;
    let (_renewed, _) = installed.lend(LAPSED).await.unwrap();
    let taken = installed.takes(given, LAPSED + 2).await;
    assert!(!taken.written.contains(&KEY), "{:?}", taken.written);
    assert_eq!(standings.get(ALICE), None);
}

#[tokio::test]
async fn nor_once_its_lease_ran_out() {
    let (installed, browser, standings) = begun_again().await;
    let given = browser.went_on(ALICE).await;
    let taken = installed
        .side
        .take_in(given, TAKE, LAPSED + 2, &Reach::Every)
        .await;
    let refused = taken.unwrap_err();
    assert_eq!(refused.detail, Some(HandoverRefusalDetail::AccountDiffers));
    assert_eq!(standings.get(ALICE), None);
}

#[tokio::test]
async fn nor_for_an_account_that_was_removed() {
    let (installed, browser, standings) = begun_again().await;
    let (older, _) = (browser.side.give(None, 4, &Reach::Every).await.unwrap(), ());
    let gone = installed.side.port(KEY).unwrap().write(KEY, None).await;
    let _digest = gone.unwrap();
    let _stamped = installed.lend(LAPSED).await.unwrap();
    let taken = installed.takes(older.records, LAPSED + 2).await;
    assert!(!taken.written.contains(&KEY), "{:?}", taken.written);
    assert_eq!(standings.get(ALICE), None);
}

const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };
