//! A v3 resume's proof and signature (CRYPTO.md §2, "Signing order").
//!
//! `proof = seal_v(SHA3-256("citadel/resume/v3" ‖ responder_id ‖ enc(binding) ‖ token ‖ answer))`
//! and `sig = FN-DSA-512(sk, "citadel/resume/v3/sig" ‖ enc(binding) ‖ proof)`. Every byte the
//! server acts on is under both; the proof does not depend on the signature, so the server opens
//! the AEAD first and verifies only a proof that opened.
//!
//! A resume that names resumes its sender gave up on has transcripts of its own: the list, its
//! count first, ends the proof's digest and follows `enc(binding)` in the signed message, each
//! under a domain no other transcript has. So no resume with a list and no resume without one
//! share a proof or a signature, wherever the list's bytes are put.

use super::admission::ResumeKey;
use super::chain::Challenge;
use super::wire::{ResumeBinding, ResumeSigScheme};
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use citadel_types::crypto::SigAlgorithm;
use citadel_user::serialization::SyncIO;
use sha3::{Digest, Sha3_256};
use zeroize::Zeroizing;

const PROOF_DOMAIN: &[u8] = b"citadel/resume/v3";
const SIG_DOMAIN: &[u8] = b"citadel/resume/v3/sig";
const PROOF_DOMAIN_GIVEN_UP: &[u8] = b"citadel/resume-given-up/v3";
const SIG_DOMAIN_GIVEN_UP: &[u8] = b"citadel/resume-given-up/v3/sig";

/// The proof's and the signature's domains for `binding`: by whether it names any resume.
fn domains(binding: &ResumeBinding) -> (&'static [u8], &'static [u8]) {
    match binding.given_up.is_empty() {
        true => (PROOF_DOMAIN, SIG_DOMAIN),
        false => (PROOF_DOMAIN_GIVEN_UP, SIG_DOMAIN_GIVEN_UP),
    }
}

pub(crate) use crate::proto::link::ResponderId;

/// A session's resume signing key: client memory only, never persisted, zeroized on drop.
pub(crate) struct SigningKey(Zeroizing<Vec<u8>>);

impl std::fmt::Debug for SigningKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SigningKey(..)")
    }
}

fn algorithm(scheme: ResumeSigScheme) -> SigAlgorithm {
    match scheme {
        ResumeSigScheme::FnDsa512Pornin03 => SigAlgorithm::FnDsa512,
    }
}

fn encoded(binding: &ResumeBinding) -> Result<Vec<u8>, NetworkError> {
    binding
        .serialize_to_vector()
        .map_err(|err| NetworkError::msg(format!("resume binding: {err}")))
}

/// The digest a proof seals.
pub(crate) fn proof_digest(
    responder: &ResponderId,
    binding: &ResumeBinding,
    token: &ResumeToken,
    link: &Challenge,
) -> Result<[u8; 32], NetworkError> {
    Ok(Sha3_256::new()
        .chain_update(domains(binding).0)
        .chain_update(responder.as_bytes())
        .chain_update(encoded(binding)?)
        .chain_update(token.to_bytes())
        .chain_update(link.answer())
        .chain_update(binding.given_up.encoded())
        .finalize()
        .into())
}

/// The client seals its proof under its live ratchet, the version `binding` names.
pub(crate) fn seal_proof<R: Ratchet>(
    ratchet: &R,
    responder: &ResponderId,
    binding: &ResumeBinding,
    token: &ResumeToken,
    link: &Challenge,
) -> Result<Vec<u8>, NetworkError> {
    ratchet
        .encrypt(proof_digest(responder, binding, token, link)?)
        .map_err(|err| NetworkError::msg(format!("resume proof: {err}")))
}

/// Whether `proof` opens under `ratchet`: to exactly the digest over `link` when it is known, or
/// at all for a link no longer kept, which proves only that its sealer held the session's keys.
pub(crate) fn proof_opens<R: Ratchet>(
    ratchet: &R,
    responder: &ResponderId,
    binding: &ResumeBinding,
    token: &ResumeToken,
    link: Option<&Challenge>,
    proof: &[u8],
) -> bool {
    let Ok(opened) = ratchet.decrypt(proof) else {
        return false;
    };
    let Some(link) = link else {
        return true;
    };
    proof_digest(responder, binding, token, link).is_ok_and(|expected| {
        opened.len() == expected.len()
            && opened
                .iter()
                .zip(expected)
                .fold(0u8, |d, (a, b)| d | (a ^ b))
                == 0
    })
}

fn sig_message(binding: &ResumeBinding, proof: &[u8]) -> Result<Vec<u8>, NetworkError> {
    let mut message = domains(binding).1.to_vec();
    message.extend_from_slice(&encoded(binding)?);
    message.extend_from_slice(&binding.given_up.encoded());
    message.extend_from_slice(proof);
    Ok(message)
}

/// A fresh resume keypair: the key the session registers, and the one its client signs with.
pub(crate) fn generate(scheme: ResumeSigScheme) -> Result<(ResumeKey, SigningKey), NetworkError> {
    let (verifying, signing) = citadel_pqcrypto::signature_keypair(algorithm(scheme))
        .map_err(|err| NetworkError::msg(format!("resume key: {err}")))?;
    let key = ResumeKey {
        scheme,
        verifying: verifying.to_vec(),
    };
    Ok((key, SigningKey(signing)))
}

/// The client signs `binding` and its sealed `proof`.
pub(crate) fn sign(
    key: &SigningKey,
    binding: &ResumeBinding,
    proof: &[u8],
) -> Result<Vec<u8>, NetworkError> {
    citadel_pqcrypto::signature_sign(
        sig_message(binding, proof)?,
        &*key.0,
        algorithm(binding.sig_scheme),
    )
    .map_err(|err| NetworkError::msg(format!("resume signature: {err}")))
}

/// The server verifies `sig` under the session's registered `key`.
pub(crate) fn verifies(key: &ResumeKey, binding: &ResumeBinding, proof: &[u8], sig: &[u8]) -> bool {
    key.scheme == binding.sig_scheme
        && sig_message(binding, proof).is_ok_and(|message| {
            citadel_pqcrypto::signature_verify(message, sig, &key.verifying, algorithm(key.scheme))
                .is_ok()
        })
}
