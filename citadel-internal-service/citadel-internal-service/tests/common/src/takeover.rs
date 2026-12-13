//! A session moved to another localhost connection, request for request as the
//! UI's "Use it here" takeover sends it.

use crate::group::recv_until;
use citadel_internal_service_types::{ConfigCommand, InternalServiceRequest, InternalServiceResponse};
use std::net::SocketAddr;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

type Tx = UnboundedSender<InternalServiceRequest>;
type Rx = UnboundedReceiver<InternalServiceResponse>;

pub fn connect_request(
    request_id: Uuid,
    server: SocketAddr,
    username: &str,
    password: &[u8],
) -> InternalServiceRequest {
    InternalServiceRequest::Connect {
        resume_lifetime_s: None,
        username: username.to_string(),
        server_address: server.to_string(),
        password: Some(password.to_vec().into()),
        security_key: false,
        recovery_phrase: None,
        connect_mode: citadel_sdk::prelude::ConnectMode::Standard { force_login: false },
        udp_mode: Default::default(),
        keep_alive_timeout: None,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        request_id,
        server_password: None,
        admission_token: None,
    }
}

pub async fn claim(
    tx: &Tx,
    rx: &mut Rx,
    cid: u64,
    only_if_orphaned: bool,
) -> InternalServiceResponse {
    let request_id = Uuid::new_v4();
    tx.send(InternalServiceRequest::ConnectionManagement {
        request_id,
        management_command: ConfigCommand::ClaimSession {
            session_cid: cid,
            only_if_orphaned,
        },
    })
    .expect("service channel open");
    recv_until(rx, "ClaimSession answer", |r| match r {
        InternalServiceResponse::ConnectionManagementSuccess(s) => {
            s.request_id == Some(request_id)
        }
        InternalServiceResponse::ConnectionManagementFailure(f) => {
            f.request_id == Some(request_id)
        }
        _ => false,
    })
    .await
}

/// The UI's takeover (TakeoverSignIn -> login-with-password -> claim-session.ts):
/// a Connect answered `SessionAlreadyActive`, a refused orphan claim, then an accepted one.
pub async fn take_over_as(
    tx: &Tx,
    rx: &mut Rx,
    cid: u64,
    server: SocketAddr,
    username: &str,
    password: &[u8],
) {
    let request_id = Uuid::new_v4();
    tx.send(connect_request(request_id, server, username, password))
        .expect("channel open");
    let answer = recv_until(rx, "takeover Connect answer", |r| match r {
        InternalServiceResponse::SessionAlreadyActive(a) => a.request_id == Some(request_id),
        InternalServiceResponse::ConnectSuccess(s) => s.request_id == Some(request_id),
        InternalServiceResponse::ConnectFailure(f) => f.request_id == Some(request_id),
        _ => false,
    })
    .await;
    let InternalServiceResponse::SessionAlreadyActive(active) = answer else {
        panic!("the takeover Connect was not answered SessionAlreadyActive: {answer:?}");
    };
    assert_eq!(
        active.cid, cid,
        "SessionAlreadyActive named another session"
    );

    match claim(tx, rx, cid, true).await {
        InternalServiceResponse::ConnectionManagementFailure(f) => assert!(
            f.error.contains("not orphaned"),
            "claim-session.ts reads 'not orphaned'; got {}",
            f.error
        ),
        other => panic!("a live session was claimable as an orphan: {other:?}"),
    }
    match claim(tx, rx, cid, false).await {
        InternalServiceResponse::ConnectionManagementSuccess(_) => {}
        other => panic!("the session was not held by the new connection: {other:?}"),
    }
}

