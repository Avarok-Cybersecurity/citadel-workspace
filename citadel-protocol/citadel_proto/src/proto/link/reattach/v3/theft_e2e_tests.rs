//! Theft and downgrade, end to end over the in-crate rig (TESTS.md B2, B8; WIRE.md §6). The rig's
//! "thief" is a second holder of the session's keys: the client's own ratchet and signing key,
//! answering a link the session has passed, on a path of its own straight to the server.
//!
//! - B2: a link snapshotted before an honest resume, presented after it commits.
//! - B8: a link two back (one resume, one rekey's rotation), presented.
//!   Each: the answer is `TheftSuspected`, the session ends on the server, the server's kernel
//!   hears `ResumeTheftSuspected` naming what was revoked, and the account's stolen list holds it.
//! - Downgrade: a v2 reattach, validly sealed, for a session locked to v3, is refused
//!   `ProofInvalid`, and the session lives on.
//!
//! Controls: treat a known-but-old link as `StaleAttempt` → B2 and B8 read no theft; skip the
//! revocation's write → the stolen list is empty; keep the session (no `sink.end()`) → the server
//! still holds it; drop the v3 lock in the v2 path → the downgrade is admitted.

use super::answer::ResumeAnswer;
use super::chain::Challenge;
use super::frame::{decode_answer, encode_resume};
use super::given_up::GivenUp;
use super::heal::sealed;
use super::migrate_freeze_e2e_tests::agree;
use super::rig::{event, Rig, PATIENCE};
use super::wire::ResumeRefusal;
use crate::prelude::*;
use crate::proto::link::journal::resume::client_journal;
use crate::proto::link::reattach::frame::{read_frame, write_frame, MAX_FIRST_FRAME_LEN};
use crate::proto::node_result::ResumeTheftSuspected;
use citadel_io::tokio;
use citadel_user::auth::pq::resume::TheftRevocation;

/// An attempt no honest client has reached.
const THIEF_ATTEMPT: u64 = 1 << 40;

/// Sends `frame` on a path of its own to the server and returns the answer `decode` reads. The
/// server may speak first on a new path (its first-packet signal); that frame is not the answer.
async fn on_own_path<A>(
    rig: &Rig,
    frame: &[u8],
    decode: impl Fn(&[u8]) -> Result<A, citadel_io::NetworkError>,
) -> A {
    let mut path = tokio::net::TcpStream::connect(rig.server_addr)
        .await
        .unwrap();
    write_frame(&mut path, frame).await.unwrap();
    for _ in 0..4 {
        let body = tokio::time::timeout(PATIENCE, read_frame(&mut path, MAX_FIRST_FRAME_LEN))
            .await
            .expect("no answer")
            .unwrap();
        if let Ok(answer) = decode(&body) {
            return answer;
        }
    }
    panic!("the server never answered on the path")
}

/// The thief: a resume over link `n`, `c`, with the session's own keys.
pub(super) async fn present(rig: &Rig, (n, c): (u64, Challenge)) -> ResumeAnswer {
    let session = rig.client_session();
    let token = session.session_manager.resume_token(rig.cid).unwrap();
    let journal = client_journal(&session).unwrap();
    let redial = super::wire::ResumeMode::Redial;
    let link = (n, c);
    let how = (THIEF_ATTEMPT, redial, false);
    let named = GivenUp::default();
    let made = {
        let resume = session.link.resume();
        let held = resume.as_ref().expect("the session resumes by v3");
        sealed(&session, held, &token, how, &journal, link, named)
    };
    let Ok((frame, _)) = made else {
        panic!("the thief's resume could not be made");
    };
    on_own_path(rig, &encode_resume(&frame).unwrap(), decode_answer).await
}

pub(super) fn link_of(rig: &Rig) -> (u64, Challenge) {
    let session = rig.client_session();
    let resume = session.link.resume();
    let held = resume.as_ref().expect("the session resumes by v3");
    (held.n, held.link)
}

async fn locked_to_v3(rig: &Rig) {
    let key = rig.key();
    rig.until("the server registered the resume key", |rig| {
        rig.server.manager.resumes_only_by_v3(&key)
    })
    .await;
}

/// One honest resume: the path is cut, the client heals over its current link, and the server
/// commits it. The client moves on first; until the server read its confirmation, that link is not
/// consumed and a new proof over it is no theft.
async fn heal_once(rig: &Rig) {
    let before = rig.client_link_index();
    rig.proxy.cut();
    rig.until("the client resumed", |rig| {
        rig.client_link_index() != before
    })
    .await;
    rig.until("the server committed the resume", agree).await;
}

/// The theft's consequences, from the server's side.
pub(super) async fn ended_as_theft(rig: &mut Rig, answer: ResumeAnswer) {
    assert!(
        matches!(answer, ResumeAnswer::Refused(ResumeRefusal::TheftSuspected)),
        "{answer:?}"
    );
    let cid = rig.cid;
    let theft = event(&mut rig.server, |e| match e {
        NodeResult::ResumeTheftSuspected(theft) if theft.cid == cid => Some(theft),
        _ => None,
    })
    .await;
    let ResumeTheftSuspected {
        device, revoked, ..
    } = theft;
    assert_eq!(device, rig.device);
    let revoked = revoked.expect("the revocation was not recorded");
    let stolen = rig
        .server
        .accounts
        .get_client_by_cid(cid)
        .await
        .unwrap()
        .expect("the account is gone")
        .stolen_devices();
    let held = match revoked {
        TheftRevocation::Credential(fpr) => stolen.credential_revoked(&fpr),
        TheftRevocation::FullFactors(device) => stolen.requires_full_factors(&device),
    };
    assert!(held, "the account's stolen list does not hold {revoked:?}");
    rig.until("the server ended the session", |rig| !rig.server_holds())
        .await;
}

#[citadel_io::tokio::test(flavor = "multi_thread")]
async fn a_new_proof_over_a_consumed_challenge_ends_the_session_as_theft() {
    let mut rig = Rig::start().await;
    locked_to_v3(&rig).await;
    let snapshot = link_of(&rig);
    heal_once(&rig).await;
    let answer = present(&rig, snapshot).await;
    ended_as_theft(&mut rig, answer).await;
}

#[citadel_io::tokio::test(flavor = "multi_thread")]
async fn a_challenge_two_links_back_is_refused_as_theft() {
    let mut rig = Rig::start().await;
    locked_to_v3(&rig).await;
    let two_back = link_of(&rig);
    heal_once(&rig).await;
    let rekey = NodeRequest::ReKey(ReKey {
        v_conn_type: VirtualTargetType::LocalGroupServer {
            session_cid: rig.cid,
        },
    });
    let _ = rig.client.remote.send(rekey).await.unwrap();
    rig.until("the rekey rotated the link", |rig| {
        rig.client_link_index() == Some(two_back.0 + 2)
    })
    .await;
    let answer = present(&rig, two_back).await;
    ended_as_theft(&mut rig, answer).await;
}

#[citadel_io::tokio::test(flavor = "multi_thread")]
async fn a_v2_reattach_of_a_v3_session_is_refused_as_a_downgrade() {
    let rig = Rig::start().await;
    locked_to_v3(&rig).await;
    let session = rig.client_session();
    let token = session.session_manager.resume_token(rig.cid).unwrap();
    let journal = client_journal(&session).unwrap();
    let made = crate::proto::link::reattach::heal_frame::reattach_frame(
        &session,
        rig.cid,
        &token,
        THIEF_ATTEMPT,
        &journal,
    );
    let Ok((frame, ..)) = made else {
        panic!("the v2 reattach could not be made");
    };
    let encoded = crate::proto::link::reattach::frame::encode_reattach(&frame).unwrap();
    let decode = crate::proto::link::reattach::frame::decode_answer;
    let answer = on_own_path(&rig, &encoded, decode).await;
    assert!(
        matches!(
            answer,
            crate::proto::link::reattach::ReattachAnswer::Refused(
                crate::proto::link::reattach::ReattachRefused {
                    reason: crate::proto::link::reattach::ReattachRefusal::ProofInvalid
                }
            )
        ),
        "{answer:?}"
    );
    assert!(rig.server_holds(), "a refused downgrade ended the session");
}
