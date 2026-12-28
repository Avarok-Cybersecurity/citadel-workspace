//! Strict CBOR, as citadel-app-sdk-types' codec: one value spanning all the bytes.

use alloc::string::{String, ToString};
use alloc::vec::Vec;
use serde::de::DeserializeOwned;
use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DecodeError(pub String);

/// CBOR of `value`; `None` only on an encoder bug (a `Vec` writer cannot fail on I/O).
pub fn encode<T: Serialize + ?Sized>(value: &T) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    ciborium::into_writer(value, &mut out).ok().map(|()| out)
}

/// Exactly one CBOR `T` spanning all of `bytes`; the caller checks the byte cap first.
pub fn decode<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, DecodeError> {
    let mut rest = bytes;
    let value = ciborium::from_reader(&mut rest).map_err(|e| DecodeError(e.to_string()))?;
    if !rest.is_empty() {
        return Err(DecodeError(alloc::format!(
            "{} trailing byte(s)",
            rest.len()
        )));
    }
    Ok(value)
}
