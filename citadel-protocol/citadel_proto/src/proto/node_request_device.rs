//! Requests for a device that holds no bundle for its account yet: a recovery with the account's
//! phrase (`RecoverAccount`), or an enrolment with a grant from one of the account's signed-in
//! devices (`EnrolDevice`). Both run a register-shaped key exchange whose ratchet becomes this
//! device's bundle.

use super::node_request::NodeRequest;
use citadel_types::crypto::PreSharedKey;
use citadel_types::proto::SessionSecuritySettings;
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::device_cert::DeviceId;
use citadel_user::device_roster::DeviceEnrolmentGrant;
use std::net::SocketAddr;

/// Recovers an account on this device, which holds no bundle for it, with the account's recovery
/// phrase (see `pq_sign_in::recover`). The server installs the new device's bundle in place of
/// every other device's. Answered with `NodeResult::RecoverOkay`, or a `RegisterFailure` that
/// reads exactly the same for a wrong phrase, an unknown name, a throttled or refused attempt.
pub struct RecoverAccount {
    pub remote_addr: SocketAddr,
    /// The server's WebSocket URL, as for `RegisterToHypernode::endpoint`.
    pub endpoint: Option<citadel_io::WebSocketEndpoint>,
    pub static_security_settings: SessionSecuritySettings,
    pub session_password: PreSharedKey,
    /// What this connection demands of the server's certificate. Required: there is no default.
    pub cert_verification: citadel_io::CertVerification,
    pub recovery: AccountRecovery,
}

/// Which account to recover, with what, and what to call this device.
#[derive(Clone, Debug)]
pub struct AccountRecovery {
    pub username: String,
    /// The phrase as this server knows it: the seed, bound to the server's canonical domain.
    pub phrase: citadel_user::auth::pq::phrase::RecoveryPhrase,
    /// 1 to 64 characters, shown with the account's security events.
    pub device_label: String,
    /// The admission token (a Turnstile response for the `recover` action), for a server that
    /// asks for one. Sent only inside the new key exchange's channel.
    pub admission: Option<String>,
}

/// Enrols this device in an account (see `pq_sign_in::enrol`). The server adds the new device's
/// bundle beside every other device's; no password and no phrase. Answered with
/// `NodeResult::EnrolOkay`, or a `RegisterFailure` whose code is `DeviceEnrolmentRefused` for any
/// grant that is unknown, spent, expired, forged or for another device or key.
pub struct EnrolDevice {
    pub remote_addr: SocketAddr,
    /// The server's WebSocket URL, as for `RegisterToHypernode::endpoint`.
    pub endpoint: Option<citadel_io::WebSocketEndpoint>,
    pub static_security_settings: SessionSecuritySettings,
    pub session_password: PreSharedKey,
    /// What this connection demands of the server's certificate. Required: there is no default.
    pub cert_verification: citadel_io::CertVerification,
    pub enrolment: DeviceEnrolment,
}

/// Which account, with which grant, as which device.
#[derive(Clone)]
pub struct DeviceEnrolment {
    pub username: String,
    pub grant: DeviceEnrolmentGrant,
    pub device_id: DeviceId,
    /// The device's ML-DSA-65 key: the one its certificate names and the grant is bound to.
    pub device_key: AccountSigningKey,
}

impl std::fmt::Debug for DeviceEnrolment {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "DeviceEnrolment({}, ..)", self.username)
    }
}

/// What a new device brings to its key exchange.
#[derive(Clone, Debug)]
pub enum NewDeviceAsk {
    Recover(AccountRecovery),
    Enrol(DeviceEnrolment),
}

impl NewDeviceAsk {
    pub fn username(&self) -> &str {
        match self {
            Self::Recover(recovery) => &recovery.username,
            Self::Enrol(enrolment) => &enrolment.username,
        }
    }
}

/// A new device's request, whichever it is.
pub(crate) struct NewDevice {
    pub remote_addr: SocketAddr,
    pub endpoint: Option<citadel_io::WebSocketEndpoint>,
    pub static_security_settings: SessionSecuritySettings,
    pub session_password: PreSharedKey,
    pub cert_verification: citadel_io::CertVerification,
    pub ask: NewDeviceAsk,
}

impl NodeRequest {
    /// The request of a device with no bundle for its account; `None` for any other request.
    pub(crate) fn into_new_device(self) -> Option<NewDevice> {
        match self {
            NodeRequest::RecoverAccount(RecoverAccount {
                remote_addr,
                endpoint,
                static_security_settings,
                session_password,
                cert_verification,
                recovery,
            }) => Some(NewDevice {
                remote_addr,
                endpoint,
                static_security_settings,
                session_password,
                cert_verification,
                ask: NewDeviceAsk::Recover(recovery),
            }),
            NodeRequest::EnrolDevice(EnrolDevice {
                remote_addr,
                endpoint,
                static_security_settings,
                session_password,
                cert_verification,
                enrolment,
            }) => Some(NewDevice {
                remote_addr,
                endpoint,
                static_security_settings,
                session_password,
                cert_verification,
                ask: NewDeviceAsk::Enrol(enrolment),
            }),
            _ => None,
        }
    }
}
