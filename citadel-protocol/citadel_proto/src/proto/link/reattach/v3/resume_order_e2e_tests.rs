//! A resume made while a rekey is landing, and two resumes whose serving tasks finish out of order,
//! end to end over the in-crate rig. Both states are set, not raced for.

use super::migrate_freeze_e2e_tests::{agree, chain, settled};
use super::overlap_e2e_tests::{heals, lives};
use super::rig::{Rig, R};
use crate::proto::misc::native_io::NativeIO;
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::session::CitadelSession;
use citadel_io::tokio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

/// The version the client's session seals under when none is named.
fn client_usable(rig: &Rig) -> Arc<AtomicU32> {
    let session = rig.client_session();
    let state = inner_state!(session.state_container);
    let crypto = state.get_virtual_connection_crypto(C2S_IDENTITY_CID);
    crypto.expect("a C2S ratchet").latest_usable_version.clone()
}

fn server_session(rig: &Rig) -> CitadelSession<R, NativeIO> {
    let sessions = &inner!(rig.server.manager).sessions;
    let held = sessions.get(&rig.key());
    held.expect("no server session").1.clone()
}

/// The client read a rekey's link, sealed under the new version, before its rekey concluded: it
/// holds that version and cannot use it for messages yet. Its resume is over that link.
#[tokio::test(flavor = "multi_thread")]
async fn a_heal_over_a_rekeys_link_before_the_rekey_concluded_keeps_the_session() {
    let (mut rig, n) = settled().await;
    let usable = client_usable(&rig);
    let landed = usable.fetch_sub(1, Ordering::SeqCst);
    rig.proxy.cut();
    heals(&mut rig).await;
    usable.store(landed, Ordering::SeqCst);
    rig.until("both ends agree", |rig| chain(rig).0 > n && agree(rig))
        .await;
    let n = chain(&rig).0;
    lives(rig, n).await;
}

/// The task that served an earlier resume hands its stream over after a later one's.
#[tokio::test(flavor = "multi_thread")]
async fn a_stream_handed_over_after_a_later_resumes_is_not_taken() {
    let (mut rig, n) = settled().await;
    rig.proxy.cut();
    heals(&mut rig).await;
    rig.until("both ends agree", |rig| chain(rig).0 > n && agree(rig))
        .await;
    let dead = tokio::net::TcpStream::connect(rig.server_addr).await;
    let taken = server_session(&rig).link.offer(
        0,
        crate::proto::misc::net::GenericNetworkStream::OrderedReliable(dead.unwrap()),
        None,
        Some(0),
    );
    assert!(!taken, "the session moved to an earlier resume's stream");
    let n = chain(&rig).0;
    lives(rig, n).await;
}
