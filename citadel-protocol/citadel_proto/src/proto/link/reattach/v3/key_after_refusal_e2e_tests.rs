//! A server that is behind refuses a resume for want of the session's key, and reads the key from
//! the old path before the client's reattach by v2 arrives, which it then refuses as a downgrade.
//! The client resumes by v3 after all.
//!
//! Control: return what `heal_frame::reattach_once` returns from `heal_attempt::no_key_yet`: the
//! heal ends refused, and the session with it.
//!
//! A server that holds another session of the account has no key for this one either, and refuses
//! both ways. The heal ends with that refusal, after one resume more.
//!
//! Control: leave `refused_v2` false: the client goes round until the server limits its rate, and
//! the heal does not end as refused `ProofInvalid`.

use super::admission::{FirstUnknown, ResumeKey};
use super::given_up::GivenUp;
use super::migrate_freeze_e2e_tests::settles;
use super::overlap_e2e_tests::{heal_ended, heals, holding, lives};
use super::rig::Rig;
use super::rig_gate::HoldAt;
use super::transcript::generate;
use super::wire::ResumeSigScheme;
use crate::proto::link::reattach::frame::MAGIC;
use crate::proto::link::reattach::heal_event::HealStep;
use crate::proto::link::reattach::ReattachRefusal;
use crate::proto::link::Millis;
use crate::proto::session_resume::ResumeToken;
use citadel_io::tokio;

/// The server as it was before it read the session's key, which is returned.
fn forgets_the_key(rig: &Rig, token: ResumeToken, n: u64) -> ResumeKey {
    let (key, signing) = generate(ResumeSigScheme::FnDsa512Pornin03).unwrap();
    let link = {
        let session = rig.client_session();
        let mut resume = session.link.resume();
        let resume = resume.as_mut().expect("the client resumes by v3");
        resume.signing = signing;
        resume.link
    };
    let name = rig.key().into();
    if let Some(holds) = inner_mut!(rig.server.manager).resume_holds.as_mut() {
        holds.issue(name, token, link, 0, Millis(0), FirstUnknown::Theft);
        for n in 1..=n {
            let _ = holds.rotate(&name, &token, (0, Millis(0)), |_, c| *c);
            holds.acknowledged(&name, &token, n, (&GivenUp::default(), 0));
        }
    }
    key
}

#[tokio::test(flavor = "multi_thread")]
async fn a_key_that_lands_after_the_refusal_for_want_of_it_keeps_the_session() {
    let gates = (HoldAt::Once(MAGIC), HoldAt::Nothing);
    let (mut rig, n) = settles(Rig::started(Some(gates)).await).await;
    let token = rig.client.manager.resume_token(rig.cid).unwrap();
    let key = forgets_the_key(&rig, token, n);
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

#[tokio::test(flavor = "multi_thread")]
async fn a_server_that_holds_another_session_ends_the_heal_with_its_refusal() {
    let (mut rig, n) = settles(Rig::start().await).await;
    let token = rig.client.manager.resume_token(rig.cid).unwrap();
    let _ = forgets_the_key(&rig, token, n);
    // To the server, the session it holds is of another sign-in than this client's.
    rig.client
        .manager
        .on_connect_success_resume_token(rig.cid, Some(ResumeToken::generate()));
    rig.proxy.cut();
    let reason = ReattachRefusal::ProofInvalid;
    assert_eq!(heal_ended(&mut rig).await, HealStep::Refused { reason });
}
