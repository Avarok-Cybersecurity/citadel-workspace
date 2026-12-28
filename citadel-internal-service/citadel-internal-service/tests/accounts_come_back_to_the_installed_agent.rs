//! The installed agent stops, the browser's goes on from its copy of the account, and the
//! installed one comes back (docs/AGENT-HANDOVER.md, "Coming back"). Over the real SDK, on real
//! stores; the browser's agent is played by a second one on a copy of the first one's store.
//!
//! Whoever Alice talks to must hear every message once and in order, and she them, whether the
//! other agent was used for a second or for long enough that everyone noticed.

use crate::agent_process::AgentProcess;
use crate::handover::{
    agent_process, both_say, copied, hears, lapsed, opens_chat, reached, records_of, says, stopped,
    window, Done, Sink, User,
};
use crate::supervised::{peer_register, spawn_agent_for, Window};
use crate::support::{expect, register, sign_in_after_restart, temp_store, username, Stream};

use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{
    AccountRecords, InternalServiceRequest, InternalServiceResponse, LeaseHolder, LeaseIntent,
};
use intersession_layer_messaging::test_seams::hold_recording;
use std::error::Error;
use std::path::{Path, PathBuf};
use std::time::Duration;
use uuid::Uuid;

/// How long after an agent stops for the peer's to have noticed, or not.
const UNNOTICED: Duration = Duration::from_millis(500);
const NOTICED: Duration = Duration::from_secs(15);
/// An agent writes an account's state behind what it does, a moment later.
const WRITTEN: Duration = Duration::from_secs(1);

/// What Alice said on either agent as its last, with Bob away: queued there, and not delivered.
#[derive(Default)]
struct Unsent {
    /// After the browser's copy was made.
    installed: Option<&'static str>,
    browsers: Option<&'static str>,
}

struct Met {
    alice: User,
    installed: PathBuf,
    browsers: PathBuf,
    bob: Window,
    bob_node: AgentProcess,
}

/// Bob goes away, Alice says `what` on the agent of `store`, that agent stops, and Bob is back.
async fn said_with_bob_away(
    (alice, store, what): (&User, &Path, &str),
    (bob, node): (Window, AgentProcess),
    (bobs_name, bobs): (&User, &Path),
) -> Result<(Window, AgentProcess), Box<dyn Error>> {
    let to = bob.cid;
    stopped(bob, node).await?;
    let (mut window, node) = alice.on(store).await?;
    says(&mut window, to, what).await?;
    tokio::time::sleep(WRITTEN).await;
    stopped(window, node).await?;
    bobs_name.on(bobs).await
}

/// Alice and Bob talk through her installed agent, and then through the browser's, which goes on
/// from a copy of it.
async fn after_the_browser_went_on(unsent: Unsent) -> Result<Met, Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) =
        common::server_info_skip_cert_verification::<citadel_sdk::prelude::StackedRatchet>();
    drop(tokio::spawn(server));
    let server = server_addr.to_string();
    let (installed, bobs) = (temp_store(), temp_store());
    let (bob_agent, mut bob_node) = agent_process(&bobs).await?;
    let (alice_agent, node) = agent_process(&installed).await?;
    let (mut a, mut b) = (reached(alice_agent).await?, reached(bob_agent).await?);
    let (name, bobs_name) = (username(), username());
    let cid = register(&mut a.0, &mut a.1, &server, &name).await??;
    let bob = register(&mut b.0, &mut b.1, &server, &bobs_name).await??;
    peer_register(&mut a, cid, &mut b, bob).await?;
    let mut alice = window(a, cid);
    let mut bob = window(b, bob);
    both_say(&mut alice, &mut bob, 1).await?;
    // Both frontiers are stored, and the copy has them.
    tokio::time::sleep(WRITTEN).await;
    stopped(alice, node).await?;
    let browsers = copied(&installed)?;
    let who = User {
        server: server.clone(),
        name,
    };
    let bobs = (
        &User {
            server,
            name: bobs_name,
        },
        bobs.as_path(),
    );
    if let Some(what) = unsent.installed {
        (bob, bob_node) =
            said_with_bob_away((&who, &installed, what), (bob, bob_node), bobs).await?;
    }
    let (mut alice, node) = who.on(&browsers).await?;
    for n in [2, 3] {
        both_say(&mut alice, &mut bob, n).await?;
    }
    tokio::time::sleep(WRITTEN).await;
    stopped(alice, node).await?;
    if let Some(what) = unsent.browsers {
        (bob, bob_node) =
            said_with_bob_away((&who, &browsers, what), (bob, bob_node), bobs).await?;
    }
    Ok(Met {
        alice: who,
        installed,
        browsers,
        bob,
        bob_node,
    })
}

/// No page hands anything back: the installed agent starts by itself, and signs in.
async fn comes_back_by_itself(away: Duration) -> Done {
    let mut met = after_the_browser_went_on(Unsent::default()).await?;
    tokio::time::sleep(away).await;
    lapsed(&met.installed, LeaseHolder::InstalledAgent)?;
    let (mut alice, _node) = met.alice.on(&met.installed).await?;
    for n in [4, 5] {
        both_say(&mut alice, &mut met.bob, n).await?;
    }
    met.bob_node.exit().await
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_back_before_anyone_noticed_loses_nothing() -> Done {
    comes_back_by_itself(UNNOTICED).await
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_back_after_a_while_loses_nothing() -> Done {
    comes_back_by_itself(NOTICED).await
}

async fn takes(agent: &mut (Sink, Stream), records: AccountRecords) -> Done {
    let request = InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records,
        lease: LeaseIntent::TakeLease { ttl_ms: 30_000 },
    };
    common::send(&mut agent.0, request).await?;
    let taken = expect(&mut agent.1, |r| match r {
        InternalServiceResponse::AccountRecordsImported(done) => Some(Ok(done)),
        InternalServiceResponse::HandoverFailure(failed) => Some(Err(failed)),
        _ => None,
    });
    let taken = taken.await?.map_err(|failed| format!("{failed:?}"))?;
    assert!(!taken.written.is_empty(), "the browser's were newer");
    Ok(())
}

/// The page hands the browser's records back before Alice signs in. What she had said on the
/// installed agent after the browser's copy is in no record that comes back.
#[tokio::test(flavor = "multi_thread")]
async fn what_the_installed_agent_still_had_to_send_goes_out() -> Done {
    let mut met = after_the_browser_went_on(Unsent {
        installed: Some("never copied"),
        browsers: Some("never sent"),
    })
    .await?;
    let records = records_of(&met.browsers).await?;
    // The browser had its copy under a lease of the installed agent's.
    lapsed(&met.installed, LeaseHolder::InstalledAgent)?;
    let (agent, _node) = spawn_agent_for::<PageTcp>(&met.installed, Some(AGENT_SUPERVISOR)).await?;
    let mut page = reached(agent).await?;
    takes(&mut page, records).await?;
    let who = &met.alice;
    let cid = sign_in_after_restart(&mut page.0, &mut page.1, &who.server, &who.name).await?;
    let mut alice = window(page, cid);
    opens_chat(&mut alice, met.bob.cid).await?;
    let both = ["never copied", "never sent"];
    assert_eq!(hears(&mut met.bob, 2).await?, both, "in the order said");
    for n in [4, 5] {
        both_say(&mut alice, &mut met.bob, n).await?;
    }
    Ok(())
}

/// The installed agent signs its accounts in by itself, so it may already run this one when the
/// page comes with what the browser has: here, a message it did not get to send.
#[tokio::test(flavor = "multi_thread")]
async fn accounts_come_back_to_an_agent_that_already_runs_them() -> Done {
    let mut met = after_the_browser_went_on(Unsent {
        browsers: Some("never sent"),
        ..Unsent::default()
    })
    .await?;
    let records = records_of(&met.browsers).await?;
    lapsed(&met.installed, LeaseHolder::InstalledAgent)?;
    let (mut alice, _node) = met.alice.on(&met.installed).await?;
    let cid = alice.cid;
    both_say(&mut alice, &mut met.bob, 4).await?;
    let mut page = (alice.sink, alice.stream);
    takes(&mut page, records).await?;
    let mut alice = window(page, cid);
    assert_eq!(hears(&mut met.bob, 1).await?, ["never sent"]);
    for n in [5, 6] {
        both_say(&mut alice, &mut met.bob, n).await?;
    }
    Ok(())
}

/// The browser's agent gives its accounts away while it still runs. What reaches it after they
/// were read is not acknowledged, so whoever sent it sends it again, to the agent that has them.
/// What Alice was shown before is in them, recorded, even when it was shown just as they went.
///
/// Control: let a stopping ILM go without its deliveries recorded (intersession-layer-messaging
/// lib.rs, the `recording` wait in `spawn_background_tasks`) -> Alice is shown "b4" again.
#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_taken_in_by_an_agent_that_gave_its_accounts_away() -> Done {
    let mut met = after_the_browser_went_on(Unsent::default()).await?;
    lapsed(&met.browsers, LeaseHolder::InstalledAgent)?;
    let (mut alice, node) = met.alice.on_the_browsers(&met.browsers).await?;
    opens_chat(&mut alice, met.bob.cid).await?;
    says(&mut alice, met.bob.cid, "a4").await?;
    assert_eq!(hears(&mut met.bob, 1).await?, ["a4"]);
    // Bob's next is shown to Alice and not yet recorded when her agent is told to give her away.
    let mut recording = hold_recording(alice.cid);
    says(&mut met.bob, alice.cid, "b4").await?;
    assert_eq!(hears(&mut alice, 1).await?, ["b4"]);
    let export = InternalServiceRequest::ExportAccountRecords {
        request_id: Uuid::new_v4(),
        renew_lease_for_ms: None,
        with_page_values: true,
        with_file_keys: true,
        only_kept_sessions: false,
    };
    common::send(&mut alice.sink, export).await?;
    tokio::time::timeout(NOTICED, recording.stopped()).await?;
    // A stop that drops the delivery does so at once; one that waits for it is let go after a while.
    let _dropped = tokio::time::timeout(UNNOTICED, recording.cut_short()).await;
    drop(recording);
    let mut given = expect(&mut alice.stream, |r| match r {
        InternalServiceResponse::AccountRecordsExported(done) => Some(done.records),
        _ => None,
    })
    .await?;
    // The one that plays the browser's agent is an installed one.
    let lease = given.lease.as_mut().ok_or("no lease was given")?;
    lease.holder = LeaseHolder::InPageAgent;
    says(&mut met.bob, alice.cid, "as it ended").await?;
    tokio::time::sleep(UNNOTICED * 4).await;
    stopped(alice, node).await?;

    lapsed(&met.installed, LeaseHolder::InstalledAgent)?;
    let (agent, _node) = spawn_agent_for::<PageTcp>(&met.installed, Some(AGENT_SUPERVISOR)).await?;
    let mut page = reached(agent).await?;
    takes(&mut page, given).await?;
    let who = &met.alice;
    let cid = sign_in_after_restart(&mut page.0, &mut page.1, &who.server, &who.name).await?;
    let mut alice = window(page, cid);
    opens_chat(&mut alice, met.bob.cid).await?;
    assert_eq!(hears(&mut alice, 1).await?, ["as it ended"]);
    both_say(&mut alice, &mut met.bob, 5).await
}
