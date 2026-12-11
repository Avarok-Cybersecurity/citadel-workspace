//! Keys and signatures as hex text: decoding, the publisher key, and its fingerprint.

use crate::{sha256, Refusal, FINGERPRINT_HEX_CHARS, PUBLIC_KEY_LEN, SIGNATURE_LEN};
use ml_dsa::{EncodedVerifyingKey, MlDsa65, VerifyingKey};

/// A signature's raw bytes from its hex text.
pub(crate) fn signature_bytes(signature: &str) -> Result<[u8; SIGNATURE_LEN], Refusal> {
    decode_exact::<SIGNATURE_LEN>(signature.trim()).map_err(Refusal::MalformedSignature)
}

/// A public key's raw bytes from its hex text.
pub(crate) fn public_key_bytes(public_key: &str) -> Result<[u8; PUBLIC_KEY_LEN], Refusal> {
    decode_exact::<PUBLIC_KEY_LEN>(public_key.trim()).map_err(Refusal::MalformedKey)
}

/// A publisher key, refusing anything not 1952 bytes of hex.
pub fn parse_public_key(text: &str) -> Result<VerifyingKey<MlDsa65>, Refusal> {
    let bytes = public_key_bytes(text)?;
    let encoded = EncodedVerifyingKey::<MlDsa65>::try_from(&bytes[..])
        .map_err(|_| Refusal::MalformedKey("not an ML-DSA-65 key".to_string()))?;
    Ok(VerifyingKey::<MlDsa65>::decode(&encoded))
}

/// What the consent screen shows for a publisher key: the first 16 hex characters of the
/// sha256 of its 1952 bytes, in groups of four (`3f2a 9c01 77de b450`).
pub fn fingerprint(public_key: &str) -> Result<String, Refusal> {
    let bytes = public_key_bytes(public_key)?;
    let digest = hex::encode(sha256(&bytes));
    let groups: Vec<&str> = (0..FINGERPRINT_HEX_CHARS)
        .step_by(4)
        .map(|at| &digest[at..at + 4])
        .collect();
    Ok(groups.join(" "))
}

pub(crate) fn decode_exact<const N: usize>(text: &str) -> Result<[u8; N], String> {
    if text.len() != N * 2 {
        return Err(format!(
            "{} hex characters, not the {} of {N} bytes",
            text.len(),
            N * 2
        ));
    }
    let mut out = [0u8; N];
    hex::decode_to_slice(text, &mut out).map_err(|e| e.to_string())?;
    Ok(out)
}
