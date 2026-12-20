//! The secret a ratchet version exports (`Ratchet::export_secret`, `Ratchet::export_pair_secret`).

use super::Ratchet;
use crate::misc::CryptError;

/// HKDF-SHA3-256 over `ratchet`'s message-layer KEM shared secret, salted with `salt ‖ version`.
pub(super) fn export<R: Ratchet>(
    ratchet: &R,
    salt: &[u8],
    label: &[u8],
    context: &[u8],
) -> Result<[u8; 32], CryptError> {
    use hkdf::Hkdf;
    use sha3::Sha3_256;
    let (pqc, _) = ratchet.get_message_pqc_and_entropy_bank_at_layer(None)?;
    let ikm = pqc.get_shared_secret()?;
    let mut salt = salt.to_vec();
    salt.extend_from_slice(&ratchet.version().to_be_bytes());
    let mut info = (label.len() as u64).to_be_bytes().to_vec();
    info.extend_from_slice(label);
    info.extend_from_slice(context);
    let mut out = [0u8; 32];
    Hkdf::<Sha3_256>::new(Some(&salt), ikm)
        .expand(&info, &mut out)
        .map_err(|_| CryptError::msg("a 32-byte HKDF-SHA3-256 expansion"))?;
    Ok(out)
}
