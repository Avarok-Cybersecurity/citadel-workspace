//! A page that cannot show the agent's account gets no copy of it, so its browser has not seen what
//! the agent has under that number. What the agent then says of the number, over real stores.

use super::super::roots_support::{agent, Agent, TTL};
use super::super::takeover::{NO_PEER, VALUES};
use super::super::unsent::tests::said;
use super::super::unsent_apart::unsent_in;
use super::tests::{apart, book, key_of, ALICE};
use super::*;
use crate::kernel::conversations::engine_fake::chat;
use crate::kernel::conversations::store::own_prefix;
use crate::kernel::handover::Reach;
use crate::kernel::kept_files::accounts::Accounts;
use crate::kernel::kept_messages::give::AGENT;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{InternalServiceRequest, LeaseIntent, UnsentApart};
use citadel_sdk::prelude::StackedRatchet;
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::serialization::SyncIO;
use uuid::Uuid;

/// The next copy for a page of this `reach`, as the browser takes it in.
async fn mirror(
    from: &Agent,
    to: &Agent,
    (book, reach): (&RemovedAccounts, &Reach),
    now: u64,
) -> BTreeSet<u64> {
    let given = from.side.give(Some(TTL), now, reach).await;
    let mut copy = given.unwrap().records;
    let left = book.keep_apart(&to.accounts, &mut copy, InPageAgent).await;
    let _taken = to.follows(copy, now + 1).await.unwrap();
    left
}

/// What a browser has under `ALICE` besides the record: a conversation, the key its files open
/// with, and a message that waits.
async fn fills(browser: &Agent) {
    let kv = browser.accounts.ledger(AGENT);
    let talk = vec![(format!("{}9", own_prefix(ALICE)), Some(b"hello".to_vec()))];
    kv.change(talk).await.unwrap();
    waits(browser).await;
}

#[tokio::test]
async fn its_removal_leaves_all_of_the_browsers_own() {
    let (installed, browser) = apart().await;
    let own = key_of(&browser, ALICE).await;
    fills(&browser).await;
    installed.takes_the_lease(1).await;
    let (book, nothing) = (book(), Reach::Shown(BTreeSet::new()));
    let left = mirror(&installed, &browser, (&book, &nothing), 2).await;
    assert_eq!(left, BTreeSet::new(), "nothing said the agent has it");

    installed.side.remove_account(ALICE).await.unwrap();
    let left = mirror(&installed, &browser, (&book, &nothing), 4).await;
    let has = browser.accounts.cid_is_registered(ALICE).await.unwrap();
    let kv = browser.accounts.ledger(AGENT);
    let talk = kv.get(&format!("{}9", own_prefix(ALICE))).await.unwrap();
    let files = browser.opens_files_of(ALICE, 2).await;
    let waiting = unsent_in(&browser.accounts, &BTreeSet::from([ALICE])).await;
    let waiting: Vec<_> = waiting.iter().map(|one| one.messages).collect();
    assert_eq!(
        (has, talk.as_deref(), files, waiting.as_slice()),
        (true, Some(&b"hello"[..]), true, &[1][..])
    );
    assert_eq!(key_of(&browser, ALICE).await, own);
    assert_eq!(left, BTreeSet::from([ALICE]));
}

#[tokio::test]
async fn one_the_agent_gave_is_not_replaced_by_another_servers() {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    installed.takes_the_lease(1).await;
    let book = book();
    let every = (&book, &Reach::Every);
    assert!(mirror(&installed, &browser, every, 2).await.is_empty());
    let own = key_of(&browser, ALICE).await;
    installed.side.remove_account(ALICE).await.unwrap();
    installed.has(ALICE, &[9]).await;
    let moved = crate::kernel::server_host::store_in(&installed.accounts, ALICE, "other.example");
    moved.await.unwrap();
    let left = mirror(&installed, &browser, every, 4).await;
    assert_eq!(left, BTreeSet::from([ALICE]));
    assert_eq!(key_of(&browser, ALICE).await, own);
}

#[tokio::test]
async fn a_key_that_does_not_read_in_the_browser_is_a_key() {
    type Account = ClientNetworkAccount<StackedRatchet, StackedRatchet>;
    let (installed, browser) = apart().await;
    installed.takes_the_lease(1).await;
    let record = browser.accounts.stored_account_record(ALICE).await.unwrap();
    let mut record = record.unwrap();
    let read = Account::deserialize_from_vector(&record).unwrap();
    let key = Some(read.p2p_signing_key().unwrap());
    let key = key.serialize_to_vector().unwrap();
    let at = record.windows(key.len()).rposition(|part| part == key);
    record.truncate(at.unwrap());
    record.push(2);
    let _cid = browser.accounts.adopt_account_record(record).await.unwrap();
    let unreadable = || async {
        let held = browser.accounts.get_cnac_by_cid(ALICE).await.unwrap();
        held.is_some_and(|held| held.p2p_signing_key_is_unreadable())
    };
    assert!(unreadable().await);
    let left = mirror(&installed, &browser, (&book(), &Reach::Every), 2).await;
    assert_eq!(left, BTreeSet::from([ALICE]));
    assert!(unreadable().await);
}

/// What the browser's agent answers to a copy that says the agent has another account of `ALICE`.
async fn told(book: &RemovedAccounts, installed: &Agent, browser: &Agent) -> Vec<UnsentApart> {
    let nothing = Reach::Shown(BTreeSet::new());
    let given = installed.side.give(Some(TTL), 6, &nothing).await;
    let mut records = given.unwrap().records;
    records.another = Some(vec![ALICE, 99]);
    let mut request = InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records,
        lease: LeaseIntent::FollowLease,
    };
    book.hears(&browser.accounts, &mut request).await
}

async fn waits(at: &Agent) {
    let (key, row) = said(1, &chat("m1", "one"));
    let put = (at.accounts).store_byte_map_value(ALICE, NO_PEER, VALUES, &key, row);
    let _none = put.await.unwrap();
}

#[tokio::test]
async fn what_the_browsers_own_still_has_to_send_is_said() {
    let (installed, browser) = apart().await;
    installed.takes_the_lease(1).await;
    waits(&browser).await;
    let unsent = told(&book(), &installed, &browser).await;
    let unsent: Vec<_> = unsent.iter().map(|one| (one.cid, one.messages)).collect();
    assert_eq!(unsent, [(ALICE, 1)]);
}

/// The agent went on from it with another key, and sends what waits in it.
#[tokio::test]
async fn a_copy_the_agent_gave_has_nothing_of_its_own_to_send() {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    waits(&installed).await;
    installed.takes_the_lease(1).await;
    let book = book();
    let _left = mirror(&installed, &browser, (&book, &Reach::Every), 2).await;
    assert!(browser.accounts.cid_is_registered(ALICE).await.unwrap());
    assert_eq!(told(&book, &installed, &browser).await, []);
}
