//! An account from before accounts had signing keys, that signed in only in the browser since: the
//! key drawn there is the account's, for someone the account was given to.

use super::*;
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::serialization::SyncIO;

const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };
/// What stands where the key would, and why it is not one.
const NEVER_WRITTEN: &[u8] = &[];
const UNREADABLE: &[u8] = &[2];

type Record = ClientNetworkAccount<
    citadel_sdk::prelude::StackedRatchet,
    citadel_sdk::prelude::StackedRatchet,
>;

impl Agent {
    /// `ALICE`'s record, ending in `instead` where her key was.
    async fn has_no_key(&self, instead: &[u8]) {
        let record = self.accounts.stored_account_record(ALICE).await.unwrap();
        let mut record = record.unwrap();
        let account = Record::deserialize_from_vector(&record).unwrap();
        let key = Some(account.p2p_signing_key().unwrap());
        let key = key.serialize_to_vector().unwrap();
        let at = record.windows(key.len()).rposition(|part| part == key);
        record.truncate(at.expect("the key is in its record"));
        record.extend(instead);
        let _cid = self.accounts.adopt_account_record(record).await.unwrap();
        let account = self.accounts.get_cnac_by_cid(ALICE).await.unwrap().unwrap();
        assert!(account.p2p_signing_key().is_none());
        assert_eq!(account.p2p_signing_key_is_unreadable(), !instead.is_empty());
    }
}

/// Both have the account with no key, as the agent gave it, and the browser signs in to it, where
/// one is drawn.
async fn drawn_in_the_browser(instead: &[u8]) -> (Agent, Agent) {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    installed.has_no_key(instead).await;
    installed.takes_the_lease(1).await;
    let (copy, _) = installed.lend(2).await.unwrap();
    let _taken = browser.follows(copy, 3).await.unwrap();
    browser.has(ALICE, &[1]).await;
    (installed, browser)
}

async fn gives(browser: &Agent, installed: &Agent) -> bool {
    let given = browser.went_on(ALICE).await;
    let nobody = NOBODY.clone();
    let taken = installed.side.take_in(given, TAKE, LAPSED + 2, &nobody);
    taken.await.unwrap().written.contains(&KEY)
}

#[tokio::test]
async fn the_key_drawn_in_the_browser_is_the_accounts() {
    let (installed, browser) = drawn_in_the_browser(NEVER_WRITTEN).await;
    assert!(gives(&browser, &installed).await);
    let key = browser.signing_key(ALICE).await;
    assert_eq!(installed.signing_key(ALICE).await, key);
    assert_eq!(installed.said(ALICE).await.as_deref(), Some(&b"hi"[..]));
}

#[tokio::test]
async fn it_is_not_taken_from_someone_the_account_was_not_given_to() {
    let (installed, _) = drawn_in_the_browser(NEVER_WRITTEN).await;
    let stranger = agent(InPageAgent).await;
    stranger.has(ALICE, &[9]).await;
    assert!(!gives(&stranger, &installed).await);
    let account = installed.accounts.get_cnac_by_cid(ALICE).await;
    assert!(account.unwrap().unwrap().p2p_signing_key().is_none());
}

#[tokio::test]
async fn a_key_that_cannot_be_read_is_not_no_key() {
    let (installed, browser) = drawn_in_the_browser(UNREADABLE).await;
    assert!(!gives(&browser, &installed).await);
}

#[tokio::test]
async fn nor_is_one_that_is_remembered_and_not_in_the_record() {
    let (installed, browser) = drawn_in_the_browser(NEVER_WRITTEN).await;
    let known = crate::kernel::handover::known_accounts::Known {
        key: Some([3; 32]),
        server: None,
    };
    installed.known.note(ALICE, known).await.unwrap();
    assert!(!gives(&browser, &installed).await);
}

#[tokio::test]
async fn a_key_that_is_here_is_never_replaced() {
    let (installed, browser) = drawn_in_the_browser(NEVER_WRITTEN).await;
    assert!(gives(&browser, &installed).await);
    let key = installed.signing_key(ALICE).await;
    browser.has(ALICE, &[1]).await;
    assert_ne!(browser.signing_key(ALICE).await, key);

    // The browser goes on from the next copy, and is the newer again.
    let later = LAPSED + 10 * TTL;
    installed.takes_the_lease(LAPSED + 3).await;
    let _lease = browser.side.claim(later, TTL).await.unwrap();
    let given = browser.side.give(None, later + 1, &Reach::Every).await;
    let given = given.unwrap().records;
    let ours = installed.side.give(None, LAPSED + 4, &Reach::Every).await;
    let of = |all: &AccountRecords| {
        all.records
            .iter()
            .find(|one| one.key == KEY)
            .unwrap()
            .generation
    };
    assert!(
        of(&given) > of(&ours.unwrap().records),
        "newer than the one here"
    );
    let nobody = NOBODY.clone();
    let taken = installed.side.take_in(given, TAKE, later + 2, &nobody);
    assert!(!taken.await.unwrap().written.contains(&KEY));
    assert_eq!(installed.signing_key(ALICE).await, key);
}
