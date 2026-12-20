//! Stable first, then WebTransport with no interruption (owner, 2026-12-18): an agent with
//! `--webtransport upgrade` signs a session in over its server's WebSocket, measures the edge
//! its server names, and moves the live session onto it through reattach v3's Migrate; when the
//! path degrades it moves the session home. Over the real SDK, the agent's own request handlers
//! and upgrade loop, a real WebTransport edge relaying to the server's WebSocket, and a relay in
//! front of the edge that counts what it carries and can be slowed (wt_upgrade_support).
//!
//! - Moved onto the edge while messages run: every echo comes back exactly once, and the
//!   session's traffic crosses the edge.
//! - Slowed past the fallback bar: the session goes home while messages run, losing and
//!   repeating nothing, and its traffic leaves the edge.
//! - A server read as 0.12.15 is never moved: the edge is measured, and no session of it is
//!   ever dialled.
//!
//! Controls (applied, run red, reverted; never committed): the upgrade loop never acting on an
//! `Upgrade` decision (upgrade.rs) → nothing crosses the edge; never acting on a `FallBack` →
//! the slowed session stays on the edge; the SDK's version gate gone
//! (`session_migrate::migrate`, and `client_migrates`' own) → the 0.12.15 session dials it.

use crate::wt_upgrade;

use citadel_internal_service_test_common as common;
use std::error::Error;
use std::time::Duration;
use wt_upgrade::{agent_signed_in, echoed_each_once, until, world};

const EVERY: Duration = Duration::from_millis(20);

#[tokio::test(flavor = "multi_thread")]
async fn a_session_moves_onto_the_edge_and_home_again_losing_and_repeating_nothing(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let world = world(None).await?;
    let (mut sink, mut stream, cid) = agent_signed_in(&world).await?;
    let shared = world.shared.clone();

    // Messages run while the agent measures the edge and moves the session onto it.
    let before = shared.carried();
    echoed_each_once(&mut sink, &mut stream, cid, ("onto", 150, EVERY)).await?;
    assert!(
        until(Duration::from_secs(20), || shared.carried() > before + 20).await,
        "the session never crossed the edge ({} datagrams)",
        shared.carried()
    );
    let moved = shared.carried();
    echoed_each_once(&mut sink, &mut stream, cid, ("on-edge", 20, EVERY)).await?;
    assert!(
        shared.carried() >= moved + 40,
        "twenty echoes on the edge crossed it {} times",
        shared.carried() - moved
    );

    // The edge's path slows past the fallback bar while messages run, until a batch of them no
    // longer crosses it: the session went home.
    shared.slow(Duration::from_millis(120));
    let mut batch = 0;
    let went_home = loop {
        let before = shared.carried();
        echoed_each_once(
            &mut sink,
            &mut stream,
            cid,
            (&format!("home{batch}-"), 10, EVERY),
        )
        .await?;
        // At most the old path's close and keep-alive cross it once the session left.
        if shared.carried() <= before + 4 {
            break true;
        }
        batch += 1;
        if batch == 40 {
            break false;
        }
    };
    assert!(went_home, "the slowed session never went home");
    shared.slow(Duration::ZERO);
    let home = shared.carried();
    echoed_each_once(&mut sink, &mut stream, cid, ("at-home", 20, EVERY)).await?;
    assert!(
        shared.carried() <= home + 4,
        "twenty echoes after going home crossed the edge {} times",
        shared.carried() - home
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_server_read_as_0_12_15_is_measured_and_never_moved() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let world = world(Some((0, 12, 15))).await?;
    let (mut sink, mut stream, cid) = agent_signed_in(&world).await?;
    let shared = world.shared.clone();
    echoed_each_once(&mut sink, &mut stream, cid, ("old", 150, EVERY)).await?;
    assert!(
        until(Duration::from_secs(10), || shared.probed() > 0).await,
        "the edge was never measured"
    );
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(shared.carried(), 0, "a 0.12.15 session dialled the edge");
    echoed_each_once(&mut sink, &mut stream, cid, ("still", 10, EVERY)).await?;
    Ok(())
}
