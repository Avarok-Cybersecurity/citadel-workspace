//! One reconnect attempt: the SDK connect, with what the session kept to sign in again,
//! bounded by the policy's attempt timeout.

use super::policy::{self, ReconnectPolicy};
use super::{Credentials, Reauth};
use crate::kernel::sign_in::KEY_REAUTH;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::FailureReason;
use citadel_io::ErrorCode;
use citadel_sdk::prelude::{
    AuthenticationRequest, CitadelClientServerConnection, NetworkError, ProtocolRemoteExt, Ratchet,
    SignInFactors,
};

/// The server does not say why it refused a device, by design; removal is what a person can act on.
pub(super) const DEVICE_REFUSED: &str = "this device can no longer sign in to this account by \
     itself; it may have been removed from the account";

/// The sign-in a reconnect makes for `username` with what its session kept, or the reason it
/// cannot make one without the user. A resume credential signs in by itself; the SDK refuses
/// an expired one by name before it dials.
pub(super) fn sign_in_again(
    username: String,
    reauth: &Reauth,
) -> Result<AuthenticationRequest, &'static str> {
    match reauth {
        Reauth::Password(password) => Ok(AuthenticationRequest::credentialed(
            username,
            password.clone(),
        )),
        Reauth::Resume(credential) => Ok(AuthenticationRequest::sign_in(
            username,
            SignInFactors::resume(credential.clone()),
        )),
        Reauth::Device(device) => Ok(AuthenticationRequest::sign_in(
            username,
            SignInFactors::device(device.clone()),
        )),
        Reauth::NeedsUser(reason) => Err(reason),
    }
}

/// What the windows hear of a refusal: the server's words, and the code they act on. A device
/// signs in with its own key, so a refusal is about the device, and nobody's password changed.
pub(super) fn refused(
    reauth: &Reauth,
    code: ErrorCode,
    message: String,
) -> (String, Option<FailureReason>) {
    let refused = policy::refusal(code, &message);
    match (reauth, refused) {
        (Reauth::Device(_), Some(ErrorCode::PreconnectRefused | ErrorCode::PqSignInFailed)) => {
            (DEVICE_REFUSED.to_string(), None)
        }
        (_, Some(ErrorCode::DeviceSignInNeedsMoreFactors)) => (KEY_REAUTH.to_string(), None),
        _ => (message, refused.and_then(policy::refusal_reason)),
    }
}

pub(super) async fn once<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    policy: &ReconnectPolicy,
    auth: AuthenticationRequest,
    credentials: Credentials,
) -> Result<CitadelClientServerConnection<R>, NetworkError> {
    let connect = this.remote().connect(
        auth,
        crate::kernel::requests::connect_mode::server_connect_mode(
            credentials.connect_mode,
            crate::kernel::requests::connect_mode::LoginOrigin::AutomaticReconnect,
        ),
        credentials.udp_mode,
        credentials.keep_alive_timeout,
        credentials.session_security_settings,
        credentials.server_password,
        this.server_certificate,
    );
    match citadel_io::time::timeout(policy.attempt_timeout, connect).await {
        Ok(result) => this.server_dialled(result),
        Err(_) => this.server_dialled(Err(NetworkError::timeout(policy.attempt_timeout.as_secs()))),
    }
}
