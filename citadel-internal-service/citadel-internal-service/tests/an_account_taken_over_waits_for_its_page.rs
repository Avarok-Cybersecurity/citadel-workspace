//! An installed agent hangs, the browser's agent signs the account in from its copy, and the
//! installed one wakes: its server holds a session of this device that is not its own. It leaves
//! that one alone until the page hands the account back, and then goes on with what was said
//! meanwhile (docs/AGENT-HANDOVER.md, "An agent that hangs and wakes").
//!
//! The browser's agent is played by a second one on a copy of the first one's store. Its sign-in
//! displaces the first one's session, which is what a woken agent finds.

use crate::agent_process::AgentProcess;
use crate::handover::{both_say, hears, lapsed, opens_chat, says, stopped, Done};
use crate::reconnect::connect;
use crate::supervised::spawn_agent_reconnecting;
use crate::support::temp_store;
use crate::taken_over::{hands_back, is_back, taken_over, written_to, BACK_WITHIN, LEFT_ALONE};
use citadel_internal_service::{ReconnectPolicy, AGENT_SUPERVISOR, SERVER_RECONNECT};
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{InternalServiceResponse, LeaseHolder};
use std::time::Duration;

const SHORT_WAIT: Duration = Duration::from_secs(12);

#[tokio::test(flavor = "multi_thread")]
async fn the_browser_goes_on_until_its_page_hands_the_account_back() -> Done {
    let store = temp_store();
    let mut met = taken_over(&store, written_to(&store).await?).await?;
    let bounced = is_back(&mut met.installed, LEFT_ALONE).await;
    assert!(!bounced, "the browser's session was displaced");
    both_say(&mut met.browser, &mut met.bob, 2).await?;
    hands_back(
        &mut met.installed,
        met.browser,
        met.browsers_node,
        &met.browsers,
    )
    .await?;
    let back = is_back(&mut met.installed, BACK_WITHIN).await;
    assert!(back, "handed back, and not signed in");
    both_say(&mut met.installed, &mut met.bob, 3).await
}

/// The browser's agent signed in afresh meanwhile, as at a reload of its page: the session the
/// server holds then is of one this agent never had, and its agent ended without a word.
#[tokio::test(flavor = "multi_thread")]
async fn it_is_taken_back_from_a_browser_that_signed_in_again() -> Done {
    let store = temp_store();
    let mut met = taken_over(&store, written_to(&store).await?).await?;
    stopped(met.browser, met.browsers_node).await?;
    let (browser, node) = met.alice.on_the_browsers(&met.browsers).await?;
    assert!(!is_back(&mut met.installed, LEFT_ALONE).await);
    hands_back(&mut met.installed, browser, node, &met.browsers).await?;
    assert!(is_back(&mut met.installed, BACK_WITHIN).await);
    both_say(&mut met.installed, &mut met.bob, 2).await
}

/// Only the account that was taken over is held back, and not from its user.
#[tokio::test(flavor = "multi_thread")]
async fn another_account_goes_on_and_a_sign_in_is_not_held_up() -> Done {
    let store = temp_store();
    let mut met = taken_over(&store, written_to(&store).await?).await?;
    assert!(!is_back(&mut met.installed, LEFT_ALONE).await);
    both_say(&mut met.carol, &mut met.bob, 2).await?;
    let (window, alice) = (&mut met.installed, &met.alice);
    let sign_in = connect(
        &mut window.sink,
        &mut window.stream,
        &alice.server,
        &alice.name,
    );
    let answer = tokio::time::timeout(BACK_WITHIN, sign_in).await??;
    assert!(
        matches!(answer, InternalServiceResponse::ConnectSuccess(_)),
        "{answer:?}"
    );
    Ok(())
}

/// Both are kept: what the browser had not sent, and what a window of the installed agent said
/// while that waited.
#[tokio::test(flavor = "multi_thread")]
async fn what_either_had_not_sent_arrives() -> Done {
    let store = temp_store();
    let mut met = taken_over(&store, written_to(&store).await?).await?;
    let (cid, bob) = (met.installed.cid, met.bob.cid);
    assert!(!is_back(&mut met.installed, LEFT_ALONE).await);
    says(&mut met.installed, bob, "said while it waited").await?;
    says(&mut met.browser, bob, "said in the browser").await?;
    hands_back(
        &mut met.installed,
        met.browser,
        met.browsers_node,
        &met.browsers,
    )
    .await?;
    assert!(is_back(&mut met.installed, BACK_WITHIN).await);
    opens_chat(&mut met.installed, bob).await?;
    let mut heard = hears(&mut met.bob, 2).await?;
    heard.sort();
    assert_eq!(heard, ["said in the browser", "said while it waited"]);
    assert_eq!(met.installed.cid, cid);
    both_say(&mut met.installed, &mut met.bob, 3).await
}

#[tokio::test(flavor = "multi_thread")]
async fn with_no_page_the_agent_signs_in_after_its_wait() -> Done {
    let store = temp_store();
    lapsed(&store, LeaseHolder::InstalledAgent)?;
    let at = store.clone();
    let policy = ReconnectPolicy {
        waits_for_a_page: SHORT_WAIT,
        ..SERVER_RECONNECT
    };
    let agent = AgentProcess::start(move || async move {
        spawn_agent_reconnecting::<PageTcp>(&at, Some(AGENT_SUPERVISOR), policy, |a| a).await
    })
    .await?;
    let mut met = taken_over(&store, agent).await?;
    let early = is_back(&mut met.installed, SHORT_WAIT / 2).await;
    assert!(!early, "it did not wait");
    assert!(is_back(&mut met.installed, BACK_WITHIN).await);
    both_say(&mut met.installed, &mut met.bob, 2).await
}
