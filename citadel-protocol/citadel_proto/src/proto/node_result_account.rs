//! The results of registering, recovering, enrolling, connecting and re-keying an account.

use super::*;

#[derive(Debug)]
pub struct RegisterOkay {
    pub ticket: Ticket,
    pub cid: u64,
    pub welcome_message: Vec<u8>,
    /// The new account's recovery phrase, 24 words, when the registration was given the server's
    /// domain (`RegisterToHypernode::recovery_domain`). Show it to the user now: the client
    /// generated it, the server holds only its key, and nothing keeps it.
    pub recovery_phrase: Option<Vec<String>>,
}

/// A recovery succeeded: this device now holds the account's only bundle. Sign in with the
/// phrase next, to a session that may manage the account's credentials.
#[derive(Debug)]
pub struct RecoverOkay {
    pub ticket: Ticket,
    pub cid: u64,
}

/// An enrolment succeeded: this device holds its own bundle for the account, beside every other
/// device's, and signs in with `device` (`SignInFactors::device`). Keep `device` secret.
#[derive(Debug)]
pub struct EnrolOkay {
    pub ticket: Ticket,
    pub cid: u64,
    pub device: citadel_user::device_roster::DeviceSignIn,
}

/// Server side: account `cid` published a revocation list that removed `devices`. Whatever the
/// server app keeps per device (a push target, say) for these devices should go with them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DevicesRevoked {
    pub cid: u64,
    pub devices: Vec<citadel_user::device_cert::DeviceId>,
}

/// Server side: the session of account `cid` on `device` was resumed by a second holder of its
/// keys. `revoked` is what the device lost: the resume credential it held, or, holding none,
/// sign-in without the account's factors.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResumeTheftSuspected {
    pub cid: u64,
    pub device: citadel_user::device_cert::DeviceId,
    pub revoked: Option<citadel_user::auth::pq::resume::TheftRevocation>,
}

#[derive(Debug)]
pub struct RegisterFailure {
    pub ticket: Ticket,
    pub error_message: String,
    /// The check to complete before trying again, when the server's admission refusal sent one
    /// (public: see `citadel_user::auth::pq::admission::AdmissionChallenge`).
    pub admission_challenge: Option<AdmissionChallenge>,
    /// The failure's stable error code, when the side that failed sent one (every post-quantum
    /// registration's refusal does), or when it failed on this side.
    pub error_code: Option<u16>,
}

#[derive(Debug)]
pub struct DeRegistration {
    pub session_cid: u64,
    pub ticket_opt: Option<Ticket>,
    pub success: bool,
}

#[derive(Debug)]
pub struct ConnectSuccess<R: Ratchet> {
    pub ticket: Ticket,
    pub session_cid: u64,
    /// The device this session is signed in as: `FIRST_DEVICE` for an account's original
    /// device and for a client that names none (see `citadel_user::device_cert::signed_in_as`).
    /// A server holds one session per signed-in device of an account.
    pub device: citadel_user::device_cert::DeviceId,
    pub remote_addr: SocketAddr,
    pub is_personal: bool,
    pub v_conn_type: VirtualConnectionType,
    pub services: citadel_user::external_services::ServicesObject,
    pub welcome_message: String,
    pub channel: Box<PeerChannel<R>>,
    pub udp_rx_opt: Option<citadel_io::tokio::sync::oneshot::Receiver<UdpChannel<R>>>,
    pub session_security_settings: SessionSecuritySettings,
    /// The server's path policy: on a client, as the server sent it (`None` when it sent none, or
    /// one that failed validation); on the server, its own.
    pub path_policy: Option<citadel_types::proto::PathPolicy>,
    /// The identity resume proofs are bound to (`link::ServerId`): on a client, as the server
    /// named itself at connect (`None` when it named none); on the server, its own.
    pub server_id: Option<crate::proto::link::ServerId>,
    /// On a client: the resume credential this sign-in was granted (see
    /// `citadel_user::auth::pq::resume`). `None` when it asked for none, the server issues none,
    /// or the sign-in was itself a resume, whose credential stays as it was.
    pub resume: Option<citadel_user::auth::pq::resume::ResumeCredential>,
    /// On a client: the longest a resume credential may live on this server, in seconds; `None`
    /// when the server issues none.
    pub resume_max_lifetime_s: Option<u64>,
}

#[derive(Debug)]
pub struct ConnectFail {
    pub ticket: Ticket,
    pub cid_opt: Option<u64>,
    pub error_message: String,
    /// As [`RegisterFailure::admission_challenge`].
    pub admission_challenge: Option<AdmissionChallenge>,
    /// The refusal's stable error code (`ErrorCode`), when the refusing side named one: what a
    /// caller matches on, in place of `error_message`.
    pub error_code: Option<u16>,
}

#[derive(Debug)]
pub struct ReKeyResult {
    pub ticket: Ticket,
    pub status: ReKeyReturnType,
    pub session_cid: u64,
}

#[derive(Debug)]
pub enum ReKeyReturnType {
    Success { version: u32 },
    AlreadyInProgress,
    Failure { err: CryptError },
}
