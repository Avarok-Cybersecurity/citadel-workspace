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
use super::again::Halt;
use super::peers::ask;
use super::route::Route;

/// What a sign-in's answer leaves to do.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum SignedIn {
    As(u64),
    /// This agent holds no account of that name: it may be registered.
    NotHeld,
    /// Not reached, or not ready: asking again may be answered otherwise.
    Unreachable(String),
    /// The agent runs the account's session already, and handed it to this sign-in.
    Active(u64),
    Refused(String),
}

pub(super) fn signed_in(answer: InternalServiceResponse) -> SignedIn {
    match answer {
        InternalServiceResponse::ConnectSuccess(ConnectSuccess { cid, .. }) => SignedIn::As(cid),
        InternalServiceResponse::ConnectFailure(ConnectFailure {
            reason_code: Some(FailureReason::NoSuchAccount),
            ..
        }) => SignedIn::NotHeld,
        InternalServiceResponse::ConnectFailure(failure) if failure.may_retry() => {
            SignedIn::Unreachable(failure.message)
        }
        InternalServiceResponse::ConnectFailure(ConnectFailure { message, .. }) => {
            SignedIn::Refused(message)
        }
        InternalServiceResponse::SessionAlreadyActive(active) => SignedIn::Active(active.cid),
        other => SignedIn::Refused(format!("unexpected answer {other:?}")),
    }
}

/// What a sign-in does next.
#[derive(Debug, PartialEq, Eq)]
enum Step {
    Run(u64),
    Register,
    Halt(Halt),
}

/// `held` is that this agent held the account before, so it is never registered: the run before
/// signed in with it, or it was registered just now.
fn next(signed_in: SignedIn, held: bool) -> Step {
    Step::Halt(match signed_in {
        SignedIn::As(cid) => return Step::Run(cid),
        // From a run that failed after signing in.
        SignedIn::Active(cid) if held => return Step::Run(cid),
        SignedIn::NotHeld if !held => return Step::Register,
        SignedIn::NotHeld => {
            Halt::Final("this agent no longer holds the account; it is not registered again".into())
        }
        SignedIn::Active(cid) => Halt::Final(format!("the session {cid} was signed in already")),
        SignedIn::Unreachable(why) => Halt::NotNow(format!("signing in failed: {why}")),
        SignedIn::Refused(why) => Halt::Final(format!("signing in was refused: {why}")),
    })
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
/// is registered once and signed in after, unless `resuming`; a refusal of either ends here.
pub(super) async fn sign_in<T: IOInterface + Sync, R: Ratchet>(
    route: &mut Route<T, R>,
    startup: &Startup,
    password: SecBuffer,
    resuming: bool,
) -> Result<u64, Halt> {
    match next(connect(route, startup, password.clone()).await?, resuming) {
        Step::Run(cid) => return Ok(cid),
        Step::Halt(halt) => return Err(halt),
        Step::Register => {}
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
    registered(ask(route, request, "registering").await?).map_err(|why| {
        Halt::Final(format!(
            "registering {} was refused: {why}",
            account.username
        ))
    })?;
    match next(connect(route, startup, password).await?, true) {
        Step::Run(cid) => Ok(cid),
        Step::Halt(halt) => Err(halt),
        Step::Register => Err(Halt::Final(format!(
            "{} is still not held after registering",
            account.username
        ))),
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
        SignedIn::Active(cid) => {
            return Err(format!(
                "the session {cid} is running; nothing was deregistered"
            ))
        }
        SignedIn::Unreachable(why) | SignedIn::Refused(why) => {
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
