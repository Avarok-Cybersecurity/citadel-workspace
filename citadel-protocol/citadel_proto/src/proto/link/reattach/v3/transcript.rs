//! A v3 resume's proof and signature (CRYPTO.md §2, "Signing order").
//!
//! `proof = seal_v(SHA3-256("citadel/resume/v3" ‖ server_id ‖ enc(binding) ‖ token ‖ answer))`
//! and `sig = FN-DSA-512(sk, "citadel/resume/v3/sig" ‖ enc(binding) ‖ proof)`. Every byte the
//! server acts on is under both; the proof does not depend on the signature, so the server opens
//! the AEAD first and verifies only a proof that opened.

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

/// The identity of the server a session was made with, bound into every proof so a code made for
/// one server never opens at another holding the same CID.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct ServerId(pub(crate) [u8; 32]);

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
    server: &ServerId,
    binding: &ResumeBinding,
    token: &ResumeToken,
    link: &Challenge,
) -> Result<[u8; 32], NetworkError> {
    Ok(Sha3_256::new()
        .chain_update(PROOF_DOMAIN)
        .chain_update(server.0)
        .chain_update(encoded(binding)?)
        .chain_update(token.to_bytes())
        .chain_update(link.answer())
        .finalize()
        .into())
}

/// The client seals its proof under its live ratchet, the version `binding` names.
pub(crate) fn seal_proof<R: Ratchet>(
    ratchet: &R,
    server: &ServerId,
    binding: &ResumeBinding,
    token: &ResumeToken,
    link: &Challenge,
) -> Result<Vec<u8>, NetworkError> {
    ratchet
        .encrypt(proof_digest(server, binding, token, link)?)
        .map_err(|err| NetworkError::msg(format!("resume proof: {err}")))
}

/// Whether `proof` opens under `ratchet`: to exactly the digest over `link` when it is known, or
/// at all for a link no longer kept, which proves only that its sealer held the session's keys.
pub(crate) fn proof_opens<R: Ratchet>(
    ratchet: &R,
    server: &ServerId,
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
    proof_digest(server, binding, token, link).is_ok_and(|expected| {
        opened.len() == expected.len()
            && opened
                .iter()
                .zip(expected)
                .fold(0u8, |d, (a, b)| d | (a ^ b))
                == 0
    })
}

fn sig_message(binding: &ResumeBinding, proof: &[u8]) -> Result<Vec<u8>, NetworkError> {
    let mut message = SIG_DOMAIN.to_vec();
    message.extend_from_slice(&encoded(binding)?);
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
