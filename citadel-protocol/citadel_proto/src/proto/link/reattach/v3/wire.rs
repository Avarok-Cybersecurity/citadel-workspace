//! What a v3 resume carries (`docs/plans/zero-rtt-resumption/WIRE.md` §3). Variants are
//! appended, never reordered.

use crate::proto::session_map::SessionKey;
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

/// The resumable link a resume names: the key its responder holds the link by, so no trial
/// decryption is made across links. Variants are appended, never reordered (a P2P link's follows).
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub(crate) enum LinkName {
    /// A C2S session: the account's CID and the signed-in device.
    C2s { cid: u64, device: DeviceId },
}

impl LinkName {
    /// The C2S session this link is, if it is one.
    pub(crate) fn c2s(&self) -> Option<SessionKey> {
        match *self {
            Self::C2s { cid, device } => Some(SessionKey::new(cid, device)),
        }
    }
}

impl From<SessionKey> for LinkName {
    fn from(key: SessionKey) -> Self {
        Self::C2s {
            cid: key.cid,
            device: key.device,
        }
    }
}

impl std::fmt::Display for LinkName {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::C2s { cid, .. } => write!(f, "C2S session {cid}"),
        }
    }
}

/// Every field the responder acts on. All of it is in the sealed transcript and under the
/// signature.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ResumeBinding {
    pub(crate) link: LinkName,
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

/// A session's first challenge, issued sealed in its connect SUCCESS (WIRE.md §2). Its index is 0.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ResumptionChallenge {
    pub(crate) c0: [u8; 32],
}

/// The first frame of a new path.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Resume {
    pub(crate) binding: ResumeBinding,
    pub(crate) proof: Vec<u8>,
    pub(crate) sig: Vec<u8>,
}

/// Why a server refused a resume: v2's refusals, with v3's appended (one type, so a heal reports
/// either the same way).
pub(crate) use crate::proto::link::reattach::ReattachRefusal as ResumeRefusal;
