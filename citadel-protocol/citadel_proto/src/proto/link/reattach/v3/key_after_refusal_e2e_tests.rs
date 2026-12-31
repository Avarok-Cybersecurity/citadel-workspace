//! A server that is behind refuses a resume for want of the session's key, and reads the key from
//! the old path before the client's reattach by v2 arrives, which it then refuses as a downgrade.
//! The client resumes by v3 after all.
//!
//! Control: return what `heal_frame::reattach_once` returns from `heal_attempt::no_key_yet`: the
//! heal ends refused, and the session with it.

use super::admission::FirstUnknown;
use super::given_up::GivenUp;
use super::migrate_freeze_e2e_tests::settles;
use super::overlap_e2e_tests::{heals, holding, lives};
use super::rig::Rig;
use super::rig_gate::HoldAt;
use super::transcript::generate;
use super::wire::ResumeSigScheme;
use crate::proto::link::reattach::frame::MAGIC;
use crate::proto::link::Millis;
use citadel_io::tokio;

#[tokio::test(flavor = "multi_thread")]
async fn a_key_that_lands_after_the_refusal_for_want_of_it_keeps_the_session() {
    let gates = (HoldAt::Once(MAGIC), HoldAt::Nothing);
    let (mut rig, n) = settles(Rig::started(Some(gates)).await).await;
    let token = rig.client.manager.resume_token(rig.cid).unwrap();
    let (key, signing) = generate(ResumeSigScheme::FnDsa512Pornin03).unwrap();
    let link = {
        let session = rig.client_session();
        let mut resume = session.link.resume();
        let resume = resume.as_mut().expect("the client resumes by v3");
        resume.signing = signing;
        resume.link
    };
    // The server as it was before it read the session's key.
    let name = rig.key().into();
    if let Some(holds) = inner_mut!(rig.server.manager).resume_holds.as_mut() {
        holds.issue(name, token, link, 0, Millis(0), FirstUnknown::Theft);
        for n in 1..=n {
            let _ = holds.rotate(&name, &token, (0, Millis(0)), |_, c| *c);
            holds.acknowledged(&name, &token, n, (&GivenUp::default(), 0));
        }
    }
    rig.proxy.cut();
    let gate = rig.gate.take().expect("a gated rig");
    holding(&gate.up, "the reattach by v2").await;
    assert!(rig
        .server
        .manager
        .register_resume_key(&rig.key(), &token, key));
    gate.up.open();
    heals(&mut rig).await;
    rig.gate = Some(gate);
    lives(rig, n + 1).await;
}
