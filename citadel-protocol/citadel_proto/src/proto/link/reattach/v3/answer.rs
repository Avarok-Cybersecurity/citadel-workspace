//! The server's answer to a v3 resume, and the client's confirmation that commits it (WIRE.md
//! §3, §4). `Resumed` is encrypted, not only authenticated: it carries the confirmation nonce,
//! which only the session's client may learn, and `next_r`, which extends the challenge chain.
//! Its counts can no longer be rewritten in the path (F2). Both are sealed under the ratchet
//! version the resume was, which both ends hold.

use super::wire::{ResumeBinding, ResumeRefusal};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use citadel_user::serialization::SyncIO;
use serde::{Deserialize, Serialize};
use sha3::{Digest, Sha3_256};

const RESUMED_DOMAIN: &[u8] = b"citadel/resume/v3/resumed";
const CONFIRM_DOMAIN: &[u8] = b"citadel/resume/v3/confirm";

/// What an admitted resume is told, sealed.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Resumed {
    /// Echoes: an answer counts only for the attempt and path it was made for.
    pub(crate) attempt: u64,
    pub(crate) path_nonce: [u8; 32],
    pub(crate) latest_version: u32,
    /// How many of the session's frames the server has received: the client sends the rest.
    pub(crate) received: u64,
    pub(crate) confirm_nonce: [u8; 32],
    pub(crate) next_r: [u8; 32],
}

/// The answer on the wire. A refusal is in the clear: there may be no session to seal under, so
/// a client never ends a session it holds on an unsealed refusal alone (THREATS.md).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum ResumeAnswer {
    Resumed(Vec<u8>),
    Refused(ResumeRefusal),
}

/// `H(confirm_nonce)`: what the server keeps, and the client presents to commit.
pub(crate) fn confirm_digest(nonce: &[u8; 32]) -> [u8; 32] {
    Sha3_256::new()
        .chain_update(CONFIRM_DOMAIN)
        .chain_update(nonce)
        .finalize()
        .into()
}

pub(super) fn sealed<R: Ratchet>(
    ratchet: &R,
    domain: &[u8],
    body: &[u8],
) -> Result<Vec<u8>, NetworkError> {
    let mut plain = domain.to_vec();
    plain.extend_from_slice(body);
    ratchet
        .encrypt(plain)
        .map_err(|err| NetworkError::msg(format!("resume answer seal: {err}")))
}

pub(super) fn opened<R: Ratchet>(ratchet: &R, domain: &[u8], seal: &[u8]) -> Option<Vec<u8>> {
    let plain = ratchet.decrypt(seal).ok()?;
    plain.strip_prefix(domain).map(<[u8]>::to_vec)
}

pub(crate) fn seal_resumed<R: Ratchet>(
    ratchet: &R,
    resumed: &Resumed,
) -> Result<Vec<u8>, NetworkError> {
    let body = resumed
        .serialize_to_vector()
        .map_err(|err| NetworkError::msg(err.into_string()))?;
    sealed(ratchet, RESUMED_DOMAIN, &body)
}

/// The server's answer to `binding`, when it opens under `ratchet` and echoes this attempt and
/// path; anything else is not an answer to this resume.
pub(crate) fn open_resumed<R: Ratchet>(
    ratchet: &R,
    seal: &[u8],
    binding: &ResumeBinding,
) -> Option<Resumed> {
    let body = opened(ratchet, RESUMED_DOMAIN, seal)?;
    let resumed = Resumed::deserialize_from_owned_vector(body).ok()?;
    (resumed.attempt == binding.attempt && resumed.path_nonce == binding.path_nonce)
        .then_some(resumed)
}

/// The client's confirmation of `attempt`: the first frame on the new path.
pub(crate) fn seal_confirm<R: Ratchet>(
    ratchet: &R,
    attempt: u64,
    confirm_nonce: &[u8; 32],
) -> Result<Vec<u8>, NetworkError> {
    let mut body = attempt.to_be_bytes().to_vec();
    body.extend_from_slice(&confirm_digest(confirm_nonce));
    sealed(ratchet, CONFIRM_DOMAIN, &body)
}

/// The attempt a confirmation names and the digest it presents, when it opens under `ratchet`.
pub(crate) fn open_confirm<R: Ratchet>(ratchet: &R, seal: &[u8]) -> Option<(u64, [u8; 32])> {
    let body = opened(ratchet, CONFIRM_DOMAIN, seal)?;
    let (attempt, digest) = body.split_first_chunk::<8>()?;
    Some((u64::from_be_bytes(*attempt), digest.try_into().ok()?))
}
