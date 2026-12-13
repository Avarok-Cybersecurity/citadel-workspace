//! What a person reads when a queue is full says whose device the messages wait for, and what
//! clears it: one device that has not received them holds every send to the account back.

use super::*;
use citadel_internal_service_connector::messenger::PeerAddress;
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceRequest, SecurityLevel,
};
use citadel_user::device_cert::FIRST_DEVICE;
use intersession_layer_messaging::MessageMetadata;

const ME: u64 = 1;
const CONTACT: u64 = 2;

fn full(to: u64, limit: QueueLimitKind) -> NetworkError<WrappedMessage> {
    let message = WrappedMessage::construct_from_parts(
        PeerAddress::new(ME, FIRST_DEVICE),
        PeerAddress::new(to, FIRST_DEVICE),
        7,
        InternalServicePayload::Request(InternalServiceRequest::Message {
            request_id: uuid::Uuid::nil(),
            message: Vec::new(),
            cid: ME,
            peer_cid: Some(to),
            security_level: SecurityLevel::Standard,
        }),
    );
    NetworkError::QueueFull {
        limit,
        queued: 1024,
        message,
    }
}

#[test]
fn a_contacts_device_that_has_not_received_them_is_named_with_the_count() {
    let said = refusal(&full(CONTACT, QueueLimitKind::PerPeer));
    assert!(
        said.starts_with("Not sent: 1024 messages are waiting for one of this contact's devices"),
        "{said}"
    );
    assert!(said.contains("remove that device"), "{said}");
}

#[test]
fn one_of_your_own_devices_is_told_apart_from_the_contacts() {
    let said = refusal(&full(ME, QueueLimitKind::PerPeer));
    assert!(said.contains("one of your own devices"), "{said}");
    assert!(!said.contains("this contact"), "{said}");
}

#[test]
fn the_account_wide_cap_keeps_its_own_words() {
    assert_eq!(
        refusal(&full(CONTACT, QueueLimitKind::Total)),
        ACCOUNT_BACKLOG
    );
}
