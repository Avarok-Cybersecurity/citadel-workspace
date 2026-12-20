use super::wire::*;
use citadel_types::proto::volunteer::{
    AdvertScope, Headroom, RttBucket, VolunteerAdvert, VolunteerControl,
};
use citadel_types::proto::{PathClass, PathClasses};
use citadel_user::serialization::SyncIO;
use serde::{Deserialize, Serialize};

fn every_message() -> Vec<VolunteerControl> {
    use VolunteerControl::*;
    let classes = PathClasses::of(&[PathClass::Control, PathClass::File]);
    vec![
        RelayIntent {
            attempt_id: u64::MAX,
            forwarder: 2,
            nonce: [0xAB; 32],
        },
        TunnelRequest {
            req_id: 1,
            target: 3,
            classes,
            est_kbps: 900,
            nonce: [1; 32],
        },
        TunnelOffer {
            offer_id: 4,
            from: 1,
            classes,
            nonce: [2; 32],
            tid: u32::MAX,
        },
        TunnelAccept { offer_id: 4 },
        TunnelDecline { offer_id: 4 },
        TunnelReady {
            req_id: 1,
            tid: 7,
            peer_rtt: Some(RttBucket::Over250Ms),
            mtu: 1247,
        },
        TunnelReady {
            req_id: 1,
            tid: 7,
            peer_rtt: None,
            mtu: 1247,
        },
        Unavailable { req_id: 1 },
        TunnelClose { tid: 7 },
        Advert(VolunteerAdvert {
            seq: 9,
            volunteer: true,
            scope: AdvertScope::TrustedNode,
            headroom: Headroom::High,
        }),
    ]
}

#[test]
fn every_message_crosses_the_wire_unchanged_and_within_the_frame_limit() {
    for msg in every_message() {
        let bytes = encode(msg.clone());
        assert!(bytes.len() <= MAX_FRAME, "{msg:?} is {} bytes", bytes.len());
        assert_eq!(decode(&bytes), Some(msg));
    }
}

/// What a later revision would send: a variant this node does not know.
#[derive(Serialize, Deserialize)]
enum Later {
    _V1(()),
    V2(u8),
}

#[test]
fn a_later_revision_or_a_truncated_frame_is_dropped() {
    let later = Later::V2(5).serialize_to_vector().unwrap();
    assert_eq!(decode(&later), None);
    let bytes = encode(VolunteerControl::TunnelClose { tid: 7 });
    assert_eq!(decode(&bytes[..bytes.len() - 1]), None);
}

#[test]
fn an_oversized_frame_is_refused_before_decoding() {
    let mut huge = encode(VolunteerControl::TunnelClose { tid: 7 });
    huge.resize(MAX_FRAME + 1, 0);
    assert_eq!(decode(&huge), None);
}

/// A topic shared by mistake once cost a protocol revision (`coordination::link_mode_topic`).
#[test]
fn the_control_topic_is_no_other_topic_of_the_endpoint() {
    use crate::proto::peer::coordination::*;
    let others = [
        RETRY_RENDEZVOUS,
        PARKED,
        PATH_LOST,
        DIRECT_TRANSPORTS,
        WEBRTC_READY,
        LINK_MODE,
    ];
    assert!(others.iter().all(|t| *t != VOLUNTEER_CONTROL));
    #[cfg(not(target_family = "wasm"))]
    {
        let native = [
            DIRECT_READY,
            TURN_SIGNALLING,
            RELEASED,
            QUIC_CERT_BINDING,
            PATH_MOVE,
            PATH_MOVE_STEP,
            P2P_RESUME_OFFER,
            P2P_PATH_RESUME,
        ];
        assert!(native.iter().all(|t| *t != VOLUNTEER_CONTROL));
    }
}
