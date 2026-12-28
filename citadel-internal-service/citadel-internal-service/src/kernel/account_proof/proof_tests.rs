//! The steps over real account stores: what a browser's copy signs, the agent it was copied from
//! accepts, and nothing else does.

use super::ledger::Level;
use super::*;
use citadel_sdk::prelude::{AccountManager, BackendType, StackedRatchet};
use citadel_user::auth::{DeclaredAuthenticationMode, PqAuthSide};
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::prelude::ConnectionInfo;
use std::sync::Arc;

type R = StackedRatchet;
type Accounts = PersistenceHandler<R, R>;
const ALICE: u64 = 7;
const BOB: u64 = 8;
const NOW: u64 = 1_000;

async fn store() -> Accounts {
    let manager = AccountManager::<R, R>::new(BackendType::InMemory, None, None, None);
    manager.await.unwrap().get_persistence_handler().clone()
}

async fn registers(accounts: &Accounts, cid: u64) {
    let account = ClientNetworkAccount::<R, R>::new_from_network_personal(
        cid,
        None,
        DeclaredAuthenticationMode::PostQuantum {
            username: format!("user{cid}"),
            full_name: format!("user{cid}"),
            side: PqAuthSide::Client,
        },
        ConnectionInfo {
            addr: "127.0.0.1:1".parse().unwrap(),
        },
    );
    accounts.save_cnac(&account.await.unwrap()).await.unwrap();
}

async fn copies(from: &Accounts, to: &Accounts, cid: u64) {
    let record = from.stored_account_record(cid).await.unwrap().unwrap();
    let _cid = to.adopt_account_record(record).await.unwrap();
}

/// The accounts `connection` has shown once `browser` signed the agent's number.
async fn shows(
    proofs: &Arc<AccountProofs>,
    agent: &Accounts,
    browser: &Accounts,
    me: Uuid,
) -> Vec<u64> {
    let asked = checks(proofs, agent, me, AccountProofStep::Ask, NOW).await;
    let Ok(AccountProofAnswer::Challenge(asked)) = asked else {
        panic!("no number: {asked:?}");
    };
    let signed = signs(browser, AccountProofStep::Sign(asked)).await;
    let Ok(AccountProofAnswer::Signed(signed)) = signed else {
        panic!("nothing signed: {signed:?}");
    };
    let shown = checks(proofs, agent, me, AccountProofStep::Show(signed), NOW).await;
    let Ok(AccountProofAnswer::Proved { cids }) = shown else {
        panic!("not looked at: {shown:?}");
    };
    cids
}

#[tokio::test]
async fn a_browser_shows_the_accounts_it_has_a_copy_of_and_no_other() {
    let (agent, browser) = (store().await, store().await);
    registers(&agent, ALICE).await;
    registers(&agent, BOB).await;
    copies(&agent, &browser, ALICE).await;
    // The same number, another account: made up, with a key of its own.
    registers(&browser, BOB).await;
    let (proofs, me) = (Arc::new(AccountProofs::default()), Uuid::new_v4());
    let _entry = proofs.admit(me);
    assert_eq!(shows(&proofs, &agent, &browser, me).await, [ALICE]);
    assert!(!proofs.may(me, ALICE, Level::SignedIn));

    copies(&agent, &browser, BOB).await;
    assert_eq!(shows(&proofs, &agent, &browser, me).await, [ALICE, BOB]);
}

#[tokio::test]
async fn neither_agent_does_the_others_part() {
    let agent = store().await;
    registers(&agent, ALICE).await;
    let (proofs, me) = (Arc::new(AccountProofs::default()), Uuid::new_v4());
    let _entry = proofs.admit(me);
    let asked = proofs.ask(me, NOW).unwrap();
    let step = AccountProofStep::Sign(asked);
    assert!(checks(&proofs, &agent, me, step, NOW).await.is_err());
    for step in [AccountProofStep::Ask, AccountProofStep::Show(Vec::new())] {
        assert!(signs(&agent, step).await.is_err());
    }
}
