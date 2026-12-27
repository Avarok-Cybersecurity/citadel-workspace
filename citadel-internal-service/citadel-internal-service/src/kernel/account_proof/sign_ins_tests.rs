use super::*;
use crate::kernel::account_proof::ledger::{AccountProofs, Level};
use citadel_internal_service_types::{ConnectFailure, SessionAlreadyActive};
use citadel_sdk::prelude::{ConnectMode, SecBuffer};
use std::sync::Arc;

const CID: u64 = 7;

fn connect(password: Option<SecBuffer>, security_key: bool) -> InternalServiceRequest {
    InternalServiceRequest::Connect {
        request_id: Uuid::nil(),
        username: "alice".into(),
        server_address: "acme.example".into(),
        password,
        security_key,
        recovery_phrase: None,
        admission_token: None,
        resume_lifetime_s: None,
        connect_mode: ConnectMode::Standard { force_login: false },
        udp_mode: Default::default(),
        keep_alive_timeout: None,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        server_password: None,
    }
}

#[test]
fn a_sign_in_that_offers_nothing_offers_no_secret() {
    assert!(!offers_a_secret(&connect(None, false)));
    assert!(offers_a_secret(&connect(
        Some(b"typed".to_vec().into()),
        false
    )));
    assert!(offers_a_secret(&connect(None, true)));
}

#[test]
fn only_a_sign_in_that_opened_an_account_shows_it() {
    let (proofs, me) = (Arc::new(AccountProofs::default()), Uuid::new_v4());
    let _entry = proofs.admit(me);
    let refused = InternalServiceResponse::ConnectFailure(ConnectFailure {
        cid: CID,
        message: "Invalid username or password".into(),
        request_id: None,
        reason_code: None,
        admission_challenge: None,
    });
    note(&proofs.showing(), me, &refused);
    assert!(proofs.accounts(me).is_empty());
    let open_already = InternalServiceResponse::SessionAlreadyActive(SessionAlreadyActive {
        cid: CID,
        username: "alice".into(),
        message: String::new(),
        request_id: None,
    });
    note(&proofs.showing(), me, &open_already);
    assert!(proofs.may(me, CID, Level::SignedIn));
}
