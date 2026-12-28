//! A resume its client gave up on, a rekey whose link the client took, and a path that dropped
//! before the server read the link's acknowledgement. The heal that follows is over the new link
//! and names what was made over the one before, so the server knows the resume when it arrives.
//! A resume over that earlier link that the client never made is still a second holder's.

use super::chain::Challenge;
use super::frame::MAGIC_V3;
use super::late_resume_e2e_tests::{holds, refusals, ENDED};
use super::migrate_freeze_e2e_tests::{agree, chain, migrate, migrated, rekey, settles};
use super::overlap_e2e_tests::{heals, holding, lives};
use super::rig::Rig;
use super::rig_gate::{GateProxy, HoldAt};
use super::rotation::RESUME_CHALLENGE_ACK;
use super::theft_e2e_tests::{ended_as_theft, link_of, present};
use crate::proto::packet::packet_flags::cmd::primary::KEEP_ALIVE;
use citadel_io::tokio;

/// What a link's acknowledgement starts with on the wire: its header's two command bytes.
const LINK_ACK: &[u8] = &[KEEP_ALIVE, RESUME_CHALLENGE_ACK];

/// A migrate's resume over link `n` is held on its way and given up on; a rekey moves the client
/// to link `n + 1`, whose acknowledgement never reaches the server; the path drops and the heal
/// commits over `n + 1`. Returns the rig, link `n`, and the gate that holds the migrate's resume.
async fn healed_past_an_unread_acknowledgement() -> (Rig, (u64, Challenge), GateProxy) {
    let gated = Some((HoldAt::Nothing, HoldAt::Nothing));
    let (mut rig, n) = settles(Rig::started(gated).await).await;
    let earlier = link_of(&rig);
    assert_eq!(earlier.0, n);
    let path = rig.gate.take().expect("a gated rig");
    let side = GateProxy::start(rig.server_addr, HoldAt::Prefix(MAGIC_V3), HoldAt::Nothing).await;
    migrate(&rig, &side).await;
    holding(&side.up, "the migrate's resume").await;
    assert!(migrated(&mut rig).await.is_err(), "it was never answered");
    path.up.hold_once(LINK_ACK);
    rekey(&rig).await;
    holding(&path.up, "the link's acknowledgement").await;
    assert_eq!(rig.client_link_index(), Some(n + 1), "the client took it");
    rig.proxy.cut();
    heals(&mut rig).await;
    rig.until("the heal committed over the rekey's link", |rig| {
        chain(rig).0 == n + 2 && agree(rig)
    })
    .await;
    (rig, earlier, side)
}

async fn arrives(rig: &Rig, side: &GateProxy) {
    let before = refusals(rig);
    side.up.open();
    rig.until("the server answered the late resume", |rig| {
        refusals(rig) != before
    })
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_given_up_resume_arriving_after_a_heal_past_an_unread_acknowledgement_keeps_the_session()
{
    let (rig, (n, _), side) = healed_past_an_unread_acknowledgement().await;
    arrives(&rig, &side).await;
    assert!(holds(&rig), "{ENDED}");
    lives(rig, n + 2).await;
}

/// What the heal names is what its client made. A resume over the same earlier link that it
/// never made ends the session, as it does anywhere.
#[tokio::test(flavor = "multi_thread")]
async fn a_resume_never_made_over_that_earlier_link_still_ends_the_session() {
    let (mut rig, earlier, side) = healed_past_an_unread_acknowledgement().await;
    arrives(&rig, &side).await;
    assert!(holds(&rig), "{ENDED}");
    let answer = present(&rig, earlier).await;
    ended_as_theft(&mut rig, answer).await;
}
