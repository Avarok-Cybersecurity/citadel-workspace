//! A note that an account was deleted in the browser, where the agent cannot tell whose account
//! it has under that number, or is signing it in.

use crate::a_damaged_account_stays_with_the_browser::damaged;
use crate::handover::following::leads;
use crate::handover::shows::asks;
use crate::handover::{copied, Done};
use crate::held_account::agent;
use crate::removal::{accounts_on, copy_for, handed_over, held, key_of, note, now_ms, settles};
use crate::restart::{listener, stop, Host};
use crate::support::temp_store;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_test_common::pq::{username, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_test_common::setup_log;
use std::net::TcpListener;
use std::time::Duration;

/// What the page hears of its note where the account's record does not read.
async fn unread<const CHECKED: bool>() -> Result<bool, Box<dyn std::error::Error>> {
    let held = held::<CHECKED>().await?;
    let store = copied(&held.store)?;
    damaged(&store, held.cid)?;
    let mut page = Window::open(agent::<PageTcp<CHECKED>>(&store).await?).await?;
    let note = held.note();
    let settled = handed_over(&mut page, Vec::new(), vec![note.clone()]).await?;
    Ok(settled.contains(&settles(&note)))
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_does_not_read_is_asked_about_again() -> Done {
    assert!(!unread::<true>().await?);
    Ok(())
}

/// To any other the answer is as for an account that is not here.
#[tokio::test(flavor = "multi_thread")]
async fn one_that_does_not_read_is_not_told_to_a_program_the_agent_does_not_know() -> Done {
    assert!(unread::<false>().await?);
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_is_signing_in_stays() -> Done {
    setup_log();
    let (server, at) = Host::new().start(listener()?);
    let here = agent::<PageTcp>(&temp_store()).await?;
    let name = username("signing-in");
    let mut page = Window::open(here).await?;
    page.register(at, &name, PASSWORD).await??;
    let cid = page.sign_in(at, &name, &password_offer()).await??;
    let _writes = asks(&mut page, leads()).await?;
    let key = key_of(cid, &copy_for(&mut page).await?.records)?;
    page.disconnect(cid).await?;
    stop(server).await;

    // It is reached, and says nothing.
    let _silent = TcpListener::bind(at)?;
    let mut other = Window::open(here).await?;
    let offer = password_offer();
    let hands_over = async {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let note = note(&key, cid, now_ms());
        assert_eq!(handed_over(&mut page, Vec::new(), vec![note]).await?, []);
        assert_eq!(accounts_on(&mut page).await?, [cid]);
        Ok(())
    };
    tokio::select! {
        ended = other.sign_in(at, &name, &offer) => Err(format!("it did not wait: {ended:?}").into()),
        done = hands_over => done,
    }
}
