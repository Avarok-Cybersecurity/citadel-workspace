//! The server id, and v3's first resumption challenge, ride in the connect SUCCESS, which is
//! sealed with the rest of the login, and read in both directions across the release that added
//! them.
//!
//! Control: drop `ok_or_default` from either field → a SUCCESS from an older server no longer
//! reads.
//! That the crafted SUCCESS carries the session's id is `citadel_sdk`'s `path_policy_at_connect`.

use crate::proto::link::reattach::v3::wire::ResumptionChallenge;
use crate::proto::link::ServerId;
use crate::proto::packet_crafter::do_connect::{ok_or_default, DoConnectFinalStatusPacket};
use citadel_user::external_services::ServicesObject;
use citadel_user::serialization::SyncIO;
use serde::{Deserialize, Serialize};

/// The SUCCESS as a server before the field wrote it.
#[derive(Serialize, Deserialize)]
struct FinalStatusBeforeServerId<'a> {
    mailbox: Option<crate::proto::peer::peer_layer::MailboxTransfer>,
    peers: Vec<citadel_types::user::MutualPeer>,
    post_login_object: ServicesObject,
    #[serde(borrow)]
    message: &'a [u8],
    resume_token: Option<crate::proto::session_resume::ResumeToken>,
    #[serde(deserialize_with = "ok_or_default", default)]
    admission_challenge: Option<citadel_user::auth::pq::admission::AdmissionChallenge>,
    #[serde(deserialize_with = "ok_or_default", default)]
    path_policy: Option<citadel_types::proto::PathPolicy>,
    #[serde(deserialize_with = "ok_or_default", default)]
    resume_grant: Option<citadel_user::auth::pq::resume::ResumeGrant>,
    #[serde(deserialize_with = "ok_or_default", default)]
    code: Option<u16>,
    #[serde(deserialize_with = "ok_or_default", default)]
    web_endpoint: Option<String>,
}

fn success(server_id: Option<ServerId>, resumption: Option<ResumptionChallenge>) -> Vec<u8> {
    DoConnectFinalStatusPacket {
        mailbox: None,
        peers: Vec::new(),
        post_login_object: ServicesObject::default(),
        message: b"welcome",
        resume_token: None,
        admission_challenge: None,
        path_policy: None,
        resume_grant: None,
        code: None,
        web_endpoint: None,
        server_id,
        resumption,
        listeners: None,
    }
    .serialize_to_vector()
    .unwrap()
}

#[test]
fn a_success_names_the_server_and_reads_in_both_directions() {
    let id = ServerId::new([0x2A; 32]);
    let bytes = success(Some(id), None);
    let here = DoConnectFinalStatusPacket::deserialize_from_vector(&bytes).unwrap();
    assert_eq!(here.server_id, Some(id));
    let older_client = FinalStatusBeforeServerId::deserialize_from_vector(&bytes).unwrap();
    assert_eq!(older_client.message, b"welcome");

    let from_older_server =
        FinalStatusBeforeServerId::deserialize_from_vector(&success(None, None))
            .unwrap()
            .serialize_to_vector()
            .unwrap();
    let read = DoConnectFinalStatusPacket::deserialize_from_vector(&from_older_server).unwrap();
    assert_eq!(read.server_id, None);
}

#[test]
fn a_success_issues_the_first_challenge_and_reads_in_both_directions() {
    let id = ServerId::new([0x2A; 32]);
    let challenge = ResumptionChallenge { c0: [0x5C; 32] };
    let bytes = success(Some(id), Some(challenge));
    let here = DoConnectFinalStatusPacket::deserialize_from_vector(&bytes).unwrap();
    assert_eq!(
        (here.server_id, here.resumption),
        (Some(id), Some(challenge))
    );
    let older_client = FinalStatusBeforeServerId::deserialize_from_vector(&bytes).unwrap();
    assert_eq!(older_client.message, b"welcome");
    // A server before v3 wrote everything but the challenge, whose `None` is its last byte.
    let mut trimmed = success(Some(id), None);
    assert_eq!(trimmed.pop(), Some(0));
    let read = DoConnectFinalStatusPacket::deserialize_from_vector(&trimmed).unwrap();
    assert_eq!((read.server_id, read.resumption), (Some(id), None));
}
