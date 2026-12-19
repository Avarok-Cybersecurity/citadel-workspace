//! A Migrate whose new path rewrites the server's CUTOVER (SWAP.md §2, design change): the frame
//! does not open, so the client never learns the boundary from it. It is ignored, not acted on:
//! once the seal deadline passes the client asks for a REWIND from what it counted, the server's
//! mark ends the migrate, and the session goes on over the new path, its chain moving with the
//! next rekey.
//!
//! Controls: fail the merge on a frame that does not open (`MergedReader::on_new`) → the session
//! ends; no rewind at the deadline (`MergedReader::timed_out` doing nothing before the switch) →
//! the migrate never ends.

use super::migrate_freeze_e2e_tests::{agree, chain, heals, migrate, migrated, rekey, settled};
use super::rig_gate::{GateProxy, HoldAt};
use super::swap_frame::MAGIC_SWAP;

#[citadel_io::tokio::test(flavor = "multi_thread")]
async fn a_tampered_cutover_is_ignored_and_the_deadline_rewinds() {
    let (mut rig, _) = settled().await;
    let gate = GateProxy::start(rig.server_addr, HoldAt::Nothing, HoldAt::Nothing).await;
    gate.down.tamper_with(MAGIC_SWAP);
    let started = std::time::Instant::now();
    migrate(&rig, &gate).await;
    assert_eq!(migrated(&mut rig).await, Ok(()));
    gate.down.tampered().await;
    let seal_deadline = crate::proto::link::test_policy::policy().seal_deadline;
    let waited = started.elapsed();
    assert!(
        waited >= seal_deadline / 2,
        "ended before the rewind: {waited:?}"
    );
    let n = chain(&rig).0;
    rekey(&rig).await;
    rig.until(
        "a rekey after the rewind moved the chain and both ends agree",
        |rig| chain(rig).0 > n && agree(rig),
    )
    .await;
    assert!(rig.server_holds(), "the server ended the session");
    heals(&mut rig, &gate).await;
}
