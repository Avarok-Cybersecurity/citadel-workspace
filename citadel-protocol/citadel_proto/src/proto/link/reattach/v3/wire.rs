//! What a v3 resume carries (`docs/plans/zero-rtt-resumption/WIRE.md` §3). Variants are
//! appended, never reordered.

use citadel_user::device_cert::DeviceId;
use serde::{Deserialize, Serialize};

/// Make-before-break, committed after one round trip, or a zero-RTT redial of a dead path.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum ResumeMode {
    Migrate,
    Redial,
}

/// The signature scheme of a session's resume key. It names the `fn-dsa` revision, whose
/// signatures are not interchangeable with another's (CRYPTO.md §2).
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum ResumeSigScheme {
    FnDsa512Pornin03,
}

/// Every field the server acts on. All of it is in the sealed transcript and under the signature.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ResumeBinding {
    pub(crate) cid: u64,
    /// Selects the session: no trial decryption across an account's devices.
    pub(crate) device: DeviceId,
    /// The index of the chain link this proof answers.
    pub(crate) epoch: u64,
    /// Strictly increasing per session.
    pub(crate) attempt: u64,
    pub(crate) mode: ResumeMode,
    pub(crate) ratchet_version: u32,
    /// Fresh per attempt.
    pub(crate) path_nonce: [u8; 32],
    /// A TLS or QUIC exporter, where both Citadel ends terminate TLS (phase 2).
    pub(crate) transport_binding: Option<[u8; 32]>,
    pub(crate) received: u64,
    pub(crate) resend_floor: u64,
    pub(crate) sent: u64,
    pub(crate) rekey_abandoned: bool,
    /// Redial: the first journal frame the client writes right behind the resume.
    pub(crate) resend_from: u64,
    pub(crate) sig_scheme: ResumeSigScheme,
}

/// The first frame of a new path.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Resume {
    pub(crate) binding: ResumeBinding,
    pub(crate) proof: Vec<u8>,
    pub(crate) sig: Vec<u8>,
}

/// Why a server refused a resume.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum ResumeRefusal {
    NotHeld,
    GraceExpired,
    StaleAttempt,
    ProofInvalid,
    JournalOverflow,
    RekeyAbandoned,
    /// Not the current link, nor the previous one while still unacknowledged.
    UnknownEpoch,
    /// The ratchet version is outside `L_e ..= L + 1`, or no longer held.
    OutsideWindow,
    /// The session registered no resume key, or one of another scheme.
    SchemeMismatch,
    /// A valid proof over a consumed link: the session has been ended.
    TheftSuspected,
    RateLimited,
}
