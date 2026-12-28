//! An account is left to its page only where another agent signed in to it
//! (kernel/reconnect/taken_over.rs). A server that restarted holds no session at all, whoever had
//! one: the agent signs in at once, though its lease ran out and a page once had its accounts.

use crate::handover::lapsed;
use crate::restart::{link_events_to_the_end, listener, stop, Door, Host};
use crate::supervised::spawn_agent_for;
use crate::support::temp_store;
use citadel_internal_service::{AGENT_SUPERVISOR, SERVER_RECONNECT};
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::LeaseHolder;
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::Window;
use std::error::Error;
use std::time::{Duration, Instant};

#[tokio::test(flavor = "multi_thread")]
async fn every_account_is_back_at_once_after_each_restart() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let host = Host::new();
    let (mut running, upstream) = host.start(listener()?);
    let door = Door::open(upstream).await?;
    let store = temp_store();
    lapsed(&store, LeaseHolder::InstalledAgent)?;
    let (agent, _node) = spawn_agent_for::<PageTcp>(&store, Some(AGENT_SUPERVISOR)).await?;
    let mut windows = Vec::new();
    for _ in 0..2 {
        let (mut window, name) = (Window::open(agent).await?, username("held"));
        let _ = window.register(door.addr, &name, PASSWORD).await??;
        let cid = window
            .sign_in(door.addr, &name, &password_offer())
            .await??;
        windows.push((window, cid));
    }
    // Twice: the second time the agent's sessions are ones it resumed or signed in to itself.
    for _ in 0..2 {
        stop(running).await;
        let upstream;
        (running, upstream) = host.start(listener()?);
        door.lead_to(upstream);
        let up = Instant::now();
        for (window, cid) in &mut windows {
            let events = link_events_to_the_end(window, *cid).await?;
            assert_eq!(events.last().map(String::as_str), Some("reconnected"));
        }
        let took = up.elapsed();
        assert!(took < Duration::from_secs(30), "{took:?}");
        assert!(took < SERVER_RECONNECT.waits_for_a_page / 2);
    }
    stop(running).await;
    Ok(())
}
