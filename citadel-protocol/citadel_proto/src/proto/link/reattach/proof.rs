//! The reattach proof, and the seal on the server's answer: the existing AEAD under the existing
//! ratchet, over transcripts that bind the claim, its journal counts and the session's resume
//! token. No new primitive (post-quantum only, §5.2).
//!
//! Each end sends again what follows the other's count, so a count rewritten in flight leaves the
//! session with a hole in it. Since [`REATTACH_INTEGRITY_SINCE`] both counts are sealed: the
//! client's in its proof ([`Integrity::Whole`]), the server's in a seal over its answer
//! ([`seal_answer`]). With an older end, both ends keep the form it knows
//! ([`Integrity::CountsUnbound`]).

use super::{ReattachBinding, Reattached};
use crate::constants::{protocol_version_at_least, REATTACH_INTEGRITY_SINCE};
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;

/// What a reattach between two ends seals, by the other end's protocol version. Each end knows
/// that version from the session's own login, so an attacker on a later path cannot change it.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Integrity {
    /// An end before [`REATTACH_INTEGRITY_SINCE`]: the proof binds the CID, the attempt, the token
    /// and the ratchet version, not the counts, and the answer crosses unsealed. Kept only so such
    /// an end still heals; it goes once `version_gate::OLDEST_PEER_PROTOCOL_VERSION` reaches
    /// [`REATTACH_INTEGRITY_SINCE`].
    CountsUnbound,
    /// The proof binds the whole binding, and the answer is sealed.
    Whole,
}

impl Integrity {
    /// The form to use with an end that announced `peer_version` at the session's login.
    pub(crate) fn with_peer(peer_version: Option<u32>) -> Self {
        if protocol_version_at_least(peer_version, REATTACH_INTEGRITY_SINCE) {
            Self::Whole
        } else {
            Self::CountsUnbound
        }
    }
}

/// Separates each transcript from every other use of the session's keys.
const DOMAIN_COUNTS_UNBOUND: &[u8] = b"citadel/link/reattach/2";
const DOMAIN: &[u8] = b"citadel/link/reattach/3";
const ANSWER_DOMAIN: &[u8] = b"citadel/link/reattached/1";

/// Every field of `binding` but the ratchet version, which each transcript places itself.
fn put_counts(bytes: &mut Vec<u8>, binding: &ReattachBinding) {
    bytes.extend_from_slice(&binding.received.to_be_bytes());
    bytes.extend_from_slice(&binding.resend_floor.to_be_bytes());
    bytes.extend_from_slice(&binding.sent.to_be_bytes());
    bytes.push(u8::from(binding.rekey_abandoned));
}

/// The bytes the proof seals: the domain tag, the claim, the session's resume token, and the
/// ratchet version sealed under, so a proof made under one version does not open as another's;
/// under [`Integrity::Whole`], the counts too.
pub(crate) fn transcript(
    integrity: Integrity,
    binding: &ReattachBinding,
    token: &ResumeToken,
    ratchet_version: u32,
) -> Vec<u8> {
    let domain = match integrity {
        Integrity::CountsUnbound => DOMAIN_COUNTS_UNBOUND,
        Integrity::Whole => DOMAIN,
    };
    let token = token.to_bytes();
    let mut bytes = Vec::with_capacity(domain.len() + 8 + 8 + token.len() + 4 + 25);
    bytes.extend_from_slice(domain);
    bytes.extend_from_slice(&binding.cid.to_be_bytes());
    bytes.extend_from_slice(&binding.attempt.to_be_bytes());
    bytes.extend_from_slice(&token);
    bytes.extend_from_slice(&ratchet_version.to_be_bytes());
    if integrity == Integrity::Whole {
        put_counts(&mut bytes, binding);
    }
    bytes
}

/// The bytes an answer's seal covers: the whole claim it answers, attempt included, so it opens
/// for that one reattach only, and the answer itself.
fn answer_transcript(binding: &ReattachBinding, answer: &Reattached) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(ANSWER_DOMAIN.len() + 8 + 8 + 4 + 25 + 4 + 8);
    bytes.extend_from_slice(ANSWER_DOMAIN);
    bytes.extend_from_slice(&binding.cid.to_be_bytes());
    bytes.extend_from_slice(&binding.attempt.to_be_bytes());
    bytes.extend_from_slice(&binding.ratchet_version.to_be_bytes());
    put_counts(&mut bytes, binding);
    bytes.extend_from_slice(&answer.latest_version.to_be_bytes());
    bytes.extend_from_slice(&answer.received.to_be_bytes());
    bytes
}

/// Constant-time equality.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |diff, (a, b)| diff | (a ^ b)) == 0
}

/// Whether `sealed` decrypts under `ratchet` to exactly `expected`.
fn opens_to<R: Ratchet>(ratchet: &R, sealed: &[u8], expected: &[u8]) -> bool {
    ratchet
        .decrypt(sealed)
        .is_ok_and(|opened| same(&opened, expected))
}

/// The client seals `binding` and its session's `token` under its live ratchet.
pub(crate) fn seal_proof<R: Ratchet>(
    ratchet: &R,
    integrity: Integrity,
    binding: &ReattachBinding,
    token: &ResumeToken,
) -> Result<Vec<u8>, NetworkError> {
    ratchet
        .encrypt(transcript(integrity, binding, token, ratchet.version()))
        .map_err(|err| NetworkError::msg(format!("reattach proof: {err}")))
}

/// The server opens `proof` under the held session's ratchet: true only when it decrypts and is
/// exactly the transcript of `binding` and the held session's `token` at that ratchet's version.
pub(crate) fn proof_opens<R: Ratchet>(
    ratchet: &R,
    integrity: Integrity,
    binding: &ReattachBinding,
    token: &ResumeToken,
    proof: &[u8],
) -> bool {
    opens_to(
        ratchet,
        proof,
        &transcript(integrity, binding, token, ratchet.version()),
    )
}

/// The server seals its `answer` to `binding` under the ratchet the proof opened under, which the
/// client holds: it sealed the proof under it.
pub(crate) fn seal_answer<R: Ratchet>(
    ratchet: &R,
    binding: &ReattachBinding,
    answer: &Reattached,
) -> Result<Vec<u8>, NetworkError> {
    ratchet
        .encrypt(answer_transcript(binding, answer))
        .map_err(|err| NetworkError::msg(format!("reattach answer seal: {err}")))
}

/// The client opens the server's `seal` under the ratchet it sealed `binding`'s proof under: true
/// only when it is exactly the seal of `answer` to `binding`.
pub(crate) fn answer_opens<R: Ratchet>(
    ratchet: &R,
    binding: &ReattachBinding,
    answer: &Reattached,
    seal: &[u8],
) -> bool {
    opens_to(ratchet, seal, &answer_transcript(binding, answer))
}
