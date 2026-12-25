//! One browser with several accounts, two at one workspace and one at another, and an installed
//! agent that has none, or some, of them.

use super::super::super::takeover::{NO_PEER, VALUES};
use super::super::super::unsent::tests::{said, what};
use super::*;

const CAROL: u64 = 9;
const ALL: [u64; 3] = [ALICE, BOB, CAROL];
const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };

async fn with_all(me: citadel_internal_service_types::LeaseHolder) -> Agent {
    let agent = agent(me).await;
    for (cid, root) in ALL.into_iter().zip(1..) {
        agent.has(cid, &[root]).await;
    }
    let elsewhere = crate::kernel::server_host::store_in(&agent.accounts, CAROL, "other.example");
    elsewhere.await.unwrap();
    agent.set_roots(CAROL, &[3]).await;
    agent
}

#[tokio::test]
async fn an_agent_that_has_nothing_takes_every_account_from_a_connection_that_shows_none() {
    let (installed, browser) = (agent(InstalledAgent).await, with_all(InPageAgent).await);
    let given = browser.side.give(None, 1, &Reach::Every).await.unwrap();
    let taken = installed
        .side
        .take_in(given.records, TAKE, 2, &NOBODY)
        .await
        .unwrap();
    assert_eq!(taken.holds, ALL);
    for (cid, root) in ALL.into_iter().zip(1..) {
        assert_eq!(installed.opens(cid).await, [root]);
        assert_eq!(
            installed.signing_key(cid).await,
            browser.signing_key(cid).await
        );
    }
}

#[tokio::test]
async fn what_shows_two_accounts_leaves_the_third_as_it_is_on_both_sides() {
    let (installed, browser) = (with_all(InstalledAgent).await, agent(InPageAgent).await);
    installed.takes_the_lease(1).await;
    let (copy, _) = installed.lend(2).await.unwrap();
    let _taken = browser.follows(copy, 3).await.unwrap();

    let two = Reach::Shown([ALICE, CAROL].into());
    let lent = installed.side.give(Some(TTL), 4, &two).await.unwrap();
    assert_eq!(lent.not_proved, [BOB]);
    let _taken = browser.follows(lent.records, 5).await.unwrap();
    for (cid, root) in ALL.into_iter().zip(1..) {
        assert!(browser.accounts.cid_is_registered(cid).await.unwrap());
        assert!(browser.opens_files_of(cid, root).await, "{cid}");
    }

    let key = installed.signing_key(BOB).await;
    browser.has(BOB, &[9]).await;
    let given = browser.went_on(ALICE).await;
    let taken = installed.side.take_in(given, TAKE, LAPSED + 2, &two).await;
    if let Ok(taken) = taken {
        let bobs = AccountRecordKey::Account { cid: BOB };
        assert!(!taken.written.contains(&bobs), "{:?}", taken.written);
    }
    assert_eq!(installed.signing_key(BOB).await, key);
    assert_eq!(installed.opens(BOB).await, [2]);
    assert!(!installed.opens_files_of(BOB, 9).await);
}

pub(super) async fn queues(agent: &Agent, id: u64, text: &[u8]) {
    let (key, row) = said(id, text);
    let put = agent
        .accounts
        .store_byte_map_value(ALICE, NO_PEER, VALUES, &key, row);
    let _none = put.await.unwrap();
}

pub(super) async fn queued(agent: &Agent) -> Vec<Vec<u8>> {
    let values = agent
        .accounts
        .get_byte_map_values_by_key(ALICE, NO_PEER, VALUES);
    let values = values.await.unwrap();
    let mut texts: Vec<_> = values.values().map(|row| what(row).1).collect();
    texts.sort();
    texts
}

#[tokio::test]
async fn what_both_still_had_to_send_is_sent_whichever_record_is_kept() {
    for agent_runs in [true, false] {
        let (installed, browser) = lent().await;
        queues(&installed, 1, b"from the agent").await;
        queues(&browser, 1, b"from the browser").await;
        let given = browser.went_on(ALICE).await;
        match agent_runs {
            true => drop(installed.lend(LAPSED).await.unwrap()),
            false => installed.side.restarted(LAPSED + 1).await.unwrap(),
        }
        let taken = installed.takes(given, LAPSED + 2).await;
        assert_eq!(taken.written.contains(&KEY), !agent_runs);
        assert_eq!(
            queued(&installed).await,
            [b"from the agent".to_vec(), b"from the browser".to_vec()],
            "agent runs: {agent_runs}"
        );
    }
}
