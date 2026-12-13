//! One test per family the window is refused, and the requests it keeps. Each family's control:
//! drop its arms from `refuses` → that family's test fails.

use super::*;
use citadel_internal_service_types::{SignInManagementOp, StepUp};
use citadel_sdk::prelude::{default_session_security_settings, UdpMode};
use uuid::Uuid;

const ID: Uuid = Uuid::nil();

#[test]
fn a_window_changes_none_of_the_accounts_devices() {
    let devices = [
        InternalServiceRequest::DeviceApproveBegin {
            request_id: ID,
            cid: 1,
            qr_text: String::new(),
            offer_b64: String::new(),
            handover: false,
        },
        InternalServiceRequest::DeviceApproveConfirm {
            request_id: ID,
            cid: 1,
            pairing_id: ID,
            codes_match: true,
        },
        InternalServiceRequest::DeviceHandoverComplete {
            request_id: ID,
            cid: 1,
            pairing_id: ID,
            proof_b64: None,
        },
        InternalServiceRequest::RevokeAccountDevice {
            request_id: ID,
            cid: 1,
            device_id_hex: String::new(),
        },
        InternalServiceRequest::CertifyWakeKey {
            request_id: ID,
            cid: 1,
            wake_key_b64: String::new(),
        },
    ];
    for request in &devices {
        assert!(refuses(request), "{request:?}");
    }
}

#[test]
fn a_window_changes_nothing_of_how_the_account_signs_in() {
    let rename = InternalServiceRequest::SignInManagement {
        request_id: ID,
        cid: 1,
        op: SignInManagementOp::ListCredentials,
        step_up: StepUp {
            password: None,
            security_key: false,
        },
    };
    assert!(refuses(&rename));
}

#[test]
fn a_window_cannot_delete_the_account() {
    let deregister = InternalServiceRequest::Deregister {
        request_id: ID,
        cid: 1,
    };
    assert!(refuses(&deregister));
}

#[test]
fn a_window_builds_no_peer_links() {
    let security = default_session_security_settings();
    let peers = [
        InternalServiceRequest::PeerRegister {
            request_id: ID,
            cid: 1,
            peer_cid: 2,
            session_security_settings: security,
            connect_after_register: false,
            peer_session_password: None,
        },
        InternalServiceRequest::PeerRegisterRespond {
            request_id: ID,
            cid: 1,
            peer_cid: 2,
            accept: true,
        },
        InternalServiceRequest::PeerConnect {
            request_id: ID,
            cid: 1,
            peer_cid: 2,
            udp_mode: UdpMode::Disabled,
            session_security_settings: security,
            peer_session_password: None,
            turn: None,
        },
        InternalServiceRequest::PeerConnectAccept {
            request_id: ID,
            cid: 1,
            peer_cid: 2,
            accept: true,
            udp_mode: UdpMode::Disabled,
            session_security_settings: security,
            peer_session_password: None,
            turn: None,
        },
    ];
    for request in &peers {
        assert!(refuses(request), "{request:?}");
    }
}

/// Control: refuse every request (`refuses` → `true`) → this fails.
#[test]
fn a_window_still_withdraws_lists_itself_and_signs_out() {
    let kept = [
        InternalServiceRequest::WithdrawOwnDevice {
            request_id: ID,
            cid: 1,
        },
        InternalServiceRequest::ListAccountDevices {
            request_id: ID,
            cid: 1,
        },
        InternalServiceRequest::GetDeviceStanding {
            request_id: ID,
            cid: 1,
        },
        InternalServiceRequest::Disconnect {
            request_id: ID,
            cid: 1,
        },
    ];
    for request in &kept {
        assert!(!refuses(request), "{request:?}");
    }
}
