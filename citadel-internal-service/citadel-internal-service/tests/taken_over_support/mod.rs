//! An account the browser's agent takes over from an installed one, and its page hands back.

use crate::agent_process::AgentProcess;
use crate::handover::following::{import, TTL_MS};
use crate::handover::{
    agent_process, both_say, copied, lapsed, reached, records_of_now, stopped, window, Done, User,
};
use crate::supervised::{peer_register, Window};
use crate::support::{expect, register, temp_store, username};
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceResponse, LeaseHolder, LeaseIntent};
use std::error::Error;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// An agent that did not wait signed in again half a second after its session was displaced.
pub const LEFT_ALONE: Duration = Duration::from_secs(10);
/// Far inside the wait for a page that never comes.
pub const BACK_WITHIN: Duration = Duration::from_secs(20);
pub const WRITTEN: Duration = Duration::from_secs(1);

pub struct Met {
    /// The installed agent's window, and its process.
    pub installed: Window,
    _agent: AgentProcess,
    /// The browser's.
    pub browser: Window,
    pub alice: User,
    pub browsers: PathBuf,
    pub browsers_node: AgentProcess,
    pub bob: Window,
    /// An account of the installed agent's that nobody takes over.
    pub carol: Window,
    _bob_agent: AgentProcess,
}

/// `agent`, which keeps its accounts in `store`, has the account taken over by the browser's.
pub async fn taken_over(
    store: &Path,
    (agent, process): (SocketAddr, AgentProcess),
) -> Result<Met, Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) =
        common::server_info_skip_cert_verification::<citadel_sdk::prelude::StackedRatchet>();
    drop(tokio::spawn(server));
    let server = server_addr.to_string();
    let (bob_agent, _bob_agent) = agent_process(&temp_store()).await?;
    let (mut a, mut b) = (reached(agent).await?, reached(bob_agent).await?);
    let name = username();
    let cid = register(&mut a.0, &mut a.1, &server, &name).await??;
    let bob = register(&mut b.0, &mut b.1, &server, &username()).await??;
    peer_register(&mut a, cid, &mut b, bob).await?;
    let mut c = reached(agent).await?;
    let carol = register(&mut c.0, &mut c.1, &server, &username()).await??;
    peer_register(&mut c, carol, &mut b, bob).await?;
    let carol = window(c, carol);
    let (mut installed, mut bob) = (window(a, cid), window(b, bob));
    both_say(&mut installed, &mut bob, 1).await?;
    tokio::time::sleep(WRITTEN).await;
    let browsers = copied(store)?;
    let alice = User { server, name };
    let (browser, browsers_node) = alice.on_the_browsers(&browsers).await?;
    Ok(Met {
        installed,
        _agent: process,
        browser,
        alice,
        browsers,
        browsers_node,
        bob,
        carol,
        _bob_agent,
    })
}

/// Whether `window` hears within `within` that its session is back at the server.
pub async fn is_back(window: &mut Window, within: Duration) -> bool {
    let cid = window.cid;
    let back = expect(&mut window.stream, |r| match r {
        InternalServiceResponse::ServerReconnected(back) => (back.cid == cid).then_some(()),
        _ => None,
    });
    matches!(tokio::time::timeout(within, back).await, Ok(Ok(())))
}

/// The browser's agent ends, and its page gives what it had to the installed one.
pub async fn hands_back(
    installed: &mut Window,
    browser: Window,
    node: AgentProcess,
    browsers: &Path,
) -> Done {
    tokio::time::sleep(WRITTEN).await;
    stopped(browser, node).await?;
    let records = records_of_now(browsers).await?;
    let take = LeaseIntent::TakeLease { ttl_ms: TTL_MS };
    common::send(&mut installed.sink, import(records, take)).await?;
    let taken = expect(&mut installed.stream, |r| match r {
        InternalServiceResponse::AccountRecordsImported(_) => Some(Ok(())),
        InternalServiceResponse::HandoverFailure(failed) => Some(Err(format!("{failed:?}"))),
        _ => None,
    });
    Ok(taken.await??)
}

/// An agent on `store` that writes the accounts, as one does that a page was ever on.
pub async fn written_to(store: &Path) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>> {
    lapsed(store, LeaseHolder::InstalledAgent)?;
    agent_process(store).await
}
