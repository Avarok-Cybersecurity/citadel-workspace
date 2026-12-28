//! One name at two workspaces, one account in the browser and the other on the installed agent, has
//! one account number. A hand-over takes the browser's other accounts and leaves that one, both
//! ways; what the browser's still has to send goes out once from there, as the page says it does,
//! and the agent started again after it takes nothing away.

use crate::a_leftover_copy_is_paired_again::{acknowledged, chat, handle, writes};
use crate::agent_process::AgentProcess;
use crate::handover::following::import;
use crate::handover::held::offers_one;
use crate::handover::shows::{asks, shows_from};
use crate::handover::{agent_process, records_of, Done};
use crate::removal::{copy_for, gives, key_of, now_ms, was_away};
use crate::supervised::interest;
use crate::support::temp_store;
use citadel_internal_service::kernel::handover::Standby;
use citadel_internal_service::kernel::kept_sessions::MemoryShelf;
use citadel_internal_service_test_common::group::peered;
use citadel_internal_service_test_common::group_rejoin::sign_out;
use citadel_internal_service_test_common::pq::{spawn_server, username, Server, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_test_common::{setup_log, PeerHandle};
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, AccountRecords, InternalServiceResponse, KeptFilesAnswer,
    LeaseIntent, UnsentApart,
};
use citadel_sdk::prelude::BackendType;
use std::error::Error;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

const SENT: &str = "sent before";
const WAITS: &str = "written while the contact was away";
/// An agent writes an account's state behind what it does, a moment later.
const WRITTEN: Duration = Duration::from_secs(1);

struct Met {
    /// The browser's, and the agent's.
    servers: [SocketAddr; 2],
    name: String,
    cid: u64,
    /// Another account of the browser's, which the agent does not have.
    other: u64,
    friend: String,
    peer: u64,
    installed: PathBuf,
    browsers: PathBuf,
    friends: PathBuf,
}

async fn signs_in(
    store: &Path,
    server: SocketAddr,
    name: &str,
) -> Result<(PeerHandle, AgentProcess), Box<dyn Error>> {
    let (agent, node) = agent_process(store).await?;
    let mut window = Window::open(agent).await?;
    let cid = window.sign_in(server, name, &password_offer()).await??;
    Ok((handle(window, cid), node))
}

async fn ends(mut window: PeerHandle, node: AgentProcess) -> Done {
    // A message that is delivered leaves the queue after that is said.
    tokio::time::sleep(WRITTEN).await;
    sign_out(&window.0, &mut window.1, window.2).await?;
    tokio::time::sleep(WRITTEN).await;
    drop(window);
    node.exit().await
}

/// The account in the browser, with a message its contact has and one that waits, and the one of
/// the same name on the installed agent.
async fn apart() -> Result<Met, Box<dyn Error>> {
    setup_log();
    let servers = [(); 2].map(|()| spawn_server(Server::PostQuantum));
    let server = servers[0];
    let (installed, browsers, friends) = (temp_store(), temp_store(), temp_store());
    let (name, friend) = (username("apart"), username("friend"));
    let (agent, node) = agent_process(&browsers).await?;
    let mut window = Window::open(agent).await?;
    let another = username("other");
    window.register(server, &another, PASSWORD).await??;
    let other = window
        .sign_in(server, &another, &password_offer())
        .await??;
    window.disconnect(other).await?;
    window.register(server, &name, PASSWORD).await??;
    let cid = window.sign_in(server, &name, &password_offer()).await??;
    let (friends_agent, friends_node) = agent_process(&friends).await?;
    let mut theirs = Window::open(friends_agent).await?;
    theirs.register(server, &friend, PASSWORD).await??;
    let peer = theirs.sign_in(server, &friend, &password_offer()).await??;
    let (mut alice, mut bob) = (handle(window, cid), handle(theirs, peer));
    peered(&mut alice, &mut bob).await?;
    writes(&mut alice, peer, SENT).await?;
    acknowledged(&mut alice).await;
    ends(bob, friends_node).await?;
    writes(&mut alice, peer, WAITS).await?;
    ends(alice, node).await?;

    let (agent, node) = agent_process(&installed).await?;
    let mut window = Window::open(agent).await?;
    let its = window.register(servers[1], &name, PASSWORD).await??.cid;
    assert_eq!(its, cid, "one name is one number on every server");
    drop(window);
    node.exit().await?;
    Ok(Met {
        servers,
        name,
        cid,
        other,
        friend,
        peer,
        installed,
        browsers,
        friends,
    })
}

fn named(records: &[AccountRecord], cid: u64) -> bool {
    let key = AccountRecordKey::Account { cid };
    (records.iter()).any(|one| one.key == key && one.bytes.is_some())
}

/// The browser's agent takes `copy` in, and what it still has to send of its own.
async fn follows(
    standby: &Standby,
    copy: AccountRecords,
) -> Result<Vec<UnsentApart>, Box<dyn Error>> {
    let answer = standby.answer(import(copy, LeaseIntent::FollowLease)).await;
    match answer {
        Some(InternalServiceResponse::AccountRecordsImported(followed)) => {
            followed.unsent_apart.ok_or("not said".into())
        }
        other => Err(format!("no copy: {other:?}").into()),
    }
}

async fn standby(met: &Met) -> Result<Standby, Box<dyn Error>> {
    let backend = BackendType::Filesystem(met.browsers.to_string_lossy().into_owned());
    Ok(Standby::open(backend, Arc::new(MemoryShelf::default())).await?)
}

/// What a page is told that showed the browser's accounts and signed in to none of the agent's.
async fn told_at_the_next_load(
    met: &Met,
    page: &mut Window,
) -> Result<Vec<UnsentApart>, Box<dyn Error>> {
    let standby = standby(met).await?;
    assert!(!shows_from(page, &standby).await?.contains(&met.cid));
    let copy = copy_for(page).await?;
    assert!(!named(&copy.records, met.cid));
    assert_eq!(copy.another.as_deref(), Some(&[met.cid][..]));
    follows(&standby, copy).await
}

/// The installed agent starts and the page hands the browser's accounts over, then copies its own
/// back. What the browser still has to send that the agent has not taken.
async fn handed_over(met: &Met) -> Result<Vec<UnsentApart>, Box<dyn Error>> {
    let mut theirs = records_of(&met.browsers).await?;
    // The browser had the lease last, so all it has is newer than what the agent has.
    let had = now_ms();
    (theirs.records.iter_mut()).for_each(|record| record.generation.lease = had);
    let session = AccountRecordKey::KeptSession { cid: met.cid };
    theirs.records.push(AccountRecord {
        key: session,
        generation: theirs.records[0].generation,
        bytes: Some(b"a session of the browser's account".to_vec()),
    });
    let own_key = key_of(met.cid, &theirs.records)?.public_key();
    let (agent, node) = agent_process(&met.installed).await?;
    let mut page = Window::open(agent).await?;
    // Signed in at the agent, its account is in what the browser copies.
    let offer = password_offer();
    let signed_in = page.sign_in(met.servers[1], &met.name, &offer);
    assert_eq!(signed_in.await??, met.cid);
    tokio::time::sleep(WRITTEN).await;
    let looked_at = |answer| matches!(answer, KeptFilesAnswer::Failed(_));
    assert!(looked_at(offers_one(&mut page, met.peer).await?));
    let taken = asks(&mut page, gives(theirs.records, None)).await?;
    let InternalServiceResponse::AccountRecordsImported(taken) = taken else {
        return Err(format!("nothing is taken: {taken:?}").into());
    };
    assert!(!looked_at(offers_one(&mut page, met.peer).await?));
    let its = AccountRecordKey::Account { cid: met.cid };
    let of_it = |key: &AccountRecordKey| [its, session].contains(key);
    assert!(!taken.written.iter().any(of_it), "{taken:?}");
    assert!(taken.holds.is_some_and(|all| all.contains(&met.other)));

    let copy = copy_for(&mut page).await?;
    let it = copy.records.iter().find(|record| record.key == its);
    let it = it.ok_or("the agent's is not in its copy")?;
    assert!(it.generation.lease > had, "older: {it:?}");
    assert_ne!(key_of(met.cid, &copy.records)?.public_key(), own_key);
    let unsent = follows(&standby(met).await?, copy).await?;
    let mut loaded = Window::open(agent).await?;
    assert_eq!(told_at_the_next_load(met, &mut loaded).await?, unsent);
    drop(loaded);
    let kept = records_of(&met.browsers).await?.records;
    assert_eq!(key_of(met.cid, &kept)?.public_key(), own_key);
    assert!(named(&kept, met.other));
    page.disconnect(met.cid).await?;
    drop(page);
    node.exit().await?;
    Ok(unsent)
}

#[tokio::test(flavor = "multi_thread")]
async fn it_stays_on_both_sides_and_its_messages_go_out_once_from_the_browser() -> Done {
    let met = apart().await?;
    let unsent = handed_over(&met).await?;
    let [one] = unsent.as_slice() else {
        return Err(format!("not one account: {unsent:?}").into());
    };
    assert_eq!((one.cid, one.messages), (met.cid, 1));
    assert!(
        one.server.contains(&met.servers[0].port().to_string()),
        "{one:?}"
    );

    // As the page tells them to: the agent has quit, and they sign in in the browser.
    let (mut alice, node) = signs_in(&met.browsers, met.servers[0], &met.name).await?;
    let (mut bob, friends_node) = signs_in(&met.friends, met.servers[0], &met.friend).await?;
    alice.0.send(interest(met.cid, met.peer, Uuid::new_v4()))?;
    let mut heard = Vec::new();
    for _ in 0..60 {
        heard = chat(&mut bob, met.cid).await?;
        if heard.len() > 1 {
            break;
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    assert_eq!(heard, [SENT, WAITS]);
    acknowledged(&mut alice).await;
    ends(alice, node).await?;

    // The agent is started again.
    was_away(&met.installed)?;
    assert_eq!(handed_over(&met).await?, []);
    let (mut alice, node) = signs_in(&met.browsers, met.servers[0], &met.name).await?;
    assert_eq!(chat(&mut alice, met.peer).await?, [SENT, WAITS]);
    assert_eq!(chat(&mut bob, met.cid).await?, [SENT, WAITS]);
    ends(alice, node).await?;
    ends(bob, friends_node).await
}
