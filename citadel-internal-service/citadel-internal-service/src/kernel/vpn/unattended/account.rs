//! The start-up file's account on this agent: signed in, registered first when this agent holds
//! no such account (once, through the handler a window's registration takes), or deregistered.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    ConnectFailure, ConnectSuccess, DeregisterFailure, FailureReason, InternalServiceRequest,
    InternalServiceResponse, RegisterFailure,
};
use citadel_sdk::prelude::{
    default_session_security_settings, ConnectMode, Ratchet, SecBuffer, UdpMode,
};
use uuid::Uuid;

use super::super::startup::Startup;
use super::peers::ask;
use super::route::Route;

/// What a sign-in's answer leaves to do.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum SignedIn {
    As(u64),
    /// This agent holds no account of that name: it may be registered.
    NotHeld,
    Refused(String),
}

pub(super) fn signed_in(answer: InternalServiceResponse) -> SignedIn {
    match answer {
        InternalServiceResponse::ConnectSuccess(ConnectSuccess { cid, .. }) => SignedIn::As(cid),
        InternalServiceResponse::ConnectFailure(ConnectFailure {
            reason_code: Some(FailureReason::NoSuchAccount),
            ..
        }) => SignedIn::NotHeld,
        InternalServiceResponse::ConnectFailure(ConnectFailure { message, .. }) => {
            SignedIn::Refused(message)
        }
        other => SignedIn::Refused(format!("unexpected answer {other:?}")),
    }
}

/// Whether the registration was made. Its success is never printed: it carries the account's
/// recovery phrase, which an unattended agent has nowhere to show and does not keep.
pub(super) fn registered(answer: InternalServiceResponse) -> Result<(), String> {
    match answer {
        InternalServiceResponse::RegisterSuccess(_) => Ok(()),
        InternalServiceResponse::RegisterFailure(RegisterFailure { message, .. }) => Err(message),
        other => Err(format!("unexpected answer {other:?}")),
    }
}

pub(super) fn deregistered(answer: InternalServiceResponse) -> Result<(), String> {
    match answer {
        InternalServiceResponse::DeregisterSuccess(_) => Ok(()),
        InternalServiceResponse::DeregisterFailure(DeregisterFailure { message, .. }) => {
            Err(message)
        }
        other => Err(format!("unexpected answer {other:?}")),
    }
}

async fn connect<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    startup: &Startup,
    password: SecBuffer,
) -> Result<SignedIn, String> {
    let request = InternalServiceRequest::Connect {
        request_id: Uuid::new_v4(),
        username: startup.account.username.clone(),
        server_address: startup.account.server.clone(),
        password: Some(password),
        security_key: false,
        recovery_phrase: None,
        admission_token: None,
        resume_lifetime_s: None,
        connect_mode: ConnectMode::Standard { force_login: false },
        udp_mode: UdpMode::Disabled,
        keep_alive_timeout: None,
        session_security_settings: default_session_security_settings(),
        server_password: None,
    };
    Ok(signed_in(ask(route, request, "signing in").await?))
}

/// The session's cid, signed in with the file's account. An account this agent does not hold
/// is registered once and signed in after; a refusal of either ends here.
pub(super) async fn sign_in<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    startup: &Startup,
    password: SecBuffer,
) -> Result<u64, String> {
    match connect(route, startup, password.clone()).await? {
        SignedIn::As(cid) => return Ok(cid),
        SignedIn::Refused(why) => return Err(format!("signing in was refused: {why}")),
        SignedIn::NotHeld => {}
    }
    let account = &startup.account;
    log::info!(target: "citadel", "[VPN] unattended: this agent holds no account {}; registering it on {}", account.username, account.server);
    let request = InternalServiceRequest::Register {
        request_id: Uuid::new_v4(),
        server_addr: account.server.clone(),
        full_name: account.username.clone(),
        username: account.username.clone(),
        proposed_password: password.clone(),
        connect_after_register: false,
        session_security_settings: default_session_security_settings(),
        server_password: None,
        admission_token: None,
        resume_lifetime_s: None,
    };
    registered(ask(route, request, "registering").await?)
        .map_err(|why| format!("registering {} was refused: {why}", account.username))?;
    match connect(route, startup, password).await? {
        SignedIn::As(cid) => Ok(cid),
        SignedIn::NotHeld => Err(format!(
            "{} is still not held after registering",
            account.username
        )),
        SignedIn::Refused(why) => Err(format!("signing in after registering was refused: {why}")),
    }
}

/// Signs in with the file's account, never registering it, and deregisters it.
pub(super) async fn deregister<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    startup: &Startup,
    password: SecBuffer,
) -> Result<(), String> {
    let username = &startup.account.username;
    let cid = match connect(route, startup, password).await? {
        SignedIn::As(cid) => cid,
        SignedIn::NotHeld => {
            return Err(format!(
                "this agent holds no account {username}; nothing was deregistered"
            ))
        }
        SignedIn::Refused(why) => {
            return Err(format!("signing in to deregister was refused: {why}"))
        }
    };
    let request = InternalServiceRequest::Deregister {
        request_id: Uuid::new_v4(),
        cid,
    };
    deregistered(ask(route, request, "deregistering").await?)
        .map_err(|why| format!("deregistering {username} was refused: {why}"))
}

#[cfg(test)]
#[path = "account_tests.rs"]
mod tests;
