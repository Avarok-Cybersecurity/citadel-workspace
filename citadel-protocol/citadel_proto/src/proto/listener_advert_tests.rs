//! Who sends and who takes a server's advertised listeners, and what a bare-address dial races.

use super::{advert_for, dial_set, taken};
use crate::constants::LISTENER_ADVERT_SINCE;
use citadel_types::proto::AdvertisedListeners;
use embedded_semver::prelude::*;
use std::net::SocketAddr;

fn version((major, minor, patch): (u8, u8, u8)) -> Option<u32> {
    Some(
        Semver::new(major as _, minor as _, patch as _)
            .to_u32()
            .unwrap(),
    )
}

fn before_the_gate() -> Option<u32> {
    let (major, minor, patch) = LISTENER_ADVERT_SINCE;
    version((major, minor, patch - 1))
}

fn advert() -> AdvertisedListeners {
    AdvertisedListeners::new(vec![
        "203.0.113.5:12349".parse().unwrap(),
        "[2001:db8::5]:12349".parse().unwrap(),
    ])
    .unwrap()
}

/// Control: drop the version filter from `advert_for` and the older client is sent it.
#[test]
fn a_server_advertises_only_to_a_client_at_the_gate() {
    let advert = advert();
    assert_eq!(
        advert_for(version(LISTENER_ADVERT_SINCE), Some(&advert)),
        Some(advert.clone())
    );
    assert_eq!(advert_for(before_the_gate(), Some(&advert)), None);
    assert_eq!(advert_for(None, Some(&advert)), None);
}

#[test]
fn a_server_that_advertises_nothing_sends_nothing() {
    assert_eq!(advert_for(version(LISTENER_ADVERT_SINCE), None), None);
}

/// Control: drop the version filter from `taken` and the older server's word is taken.
#[test]
fn a_client_takes_the_advertisement_only_from_a_server_at_the_gate() {
    assert_eq!(
        taken(version(LISTENER_ADVERT_SINCE), Some(advert())),
        Some(advert())
    );
    assert_eq!(taken(before_the_gate(), Some(advert())), None);
    assert_eq!(taken(None, Some(advert())), None);
}

#[test]
fn a_bare_address_dial_races_the_server_and_each_other_address_once() {
    let addr: SocketAddr = "203.0.113.5:12349".parse().unwrap();
    let v6: SocketAddr = "[2001:db8::5]:12349".parse().unwrap();
    assert_eq!(dial_set(addr, advert().addrs()), vec![addr, v6]);
    assert_eq!(dial_set(addr, &[]), vec![addr]);
}

/// The advertisement rides in the connect SUCCESS and reads in both directions across the release
/// that added it. Control: drop `ok_or_default` from the field and a SUCCESS from an older server
/// no longer reads.
mod wire {
    use super::advert;
    use crate::proto::packet_crafter::do_connect::{ok_or_default, DoConnectFinalStatusPacket};
    use citadel_user::external_services::ServicesObject;
    use citadel_user::serialization::SyncIO;
    use serde::{Deserialize, Serialize};

    /// The SUCCESS as a client before the field read it.
    #[derive(Serialize, Deserialize)]
    struct FinalStatusBeforeListeners<'a> {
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
        #[serde(deserialize_with = "ok_or_default", default)]
        server_id: Option<crate::proto::link::ServerId>,
        #[serde(deserialize_with = "ok_or_default", default)]
        resumption: Option<crate::proto::link::reattach::v3::wire::ResumptionChallenge>,
    }

    fn success(listeners: Option<citadel_types::proto::AdvertisedListeners>) -> Vec<u8> {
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
            server_id: None,
            resumption: None,
            listeners,
        }
        .serialize_to_vector()
        .unwrap()
    }

    #[test]
    fn a_success_carries_the_listeners_and_reads_in_both_directions() {
        let bytes = success(Some(advert()));
        let here = DoConnectFinalStatusPacket::deserialize_from_vector(&bytes).unwrap();
        assert_eq!(here.listeners, Some(advert()));
        let older_client = FinalStatusBeforeListeners::deserialize_from_vector(&bytes).unwrap();
        assert_eq!(older_client.message, b"welcome");

        let from_older_server = FinalStatusBeforeListeners::deserialize_from_vector(&success(None))
            .unwrap()
            .serialize_to_vector()
            .unwrap();
        let read = DoConnectFinalStatusPacket::deserialize_from_vector(&from_older_server).unwrap();
        assert_eq!(read.listeners, None);
    }
}
