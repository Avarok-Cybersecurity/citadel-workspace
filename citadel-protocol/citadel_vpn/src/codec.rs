//! Bincode as `bincode::serialize` writes it, read with a size bound so a hostile length prefix
//! cannot ask for an allocation past the bound.

use bincode::Options;
use serde::de::DeserializeOwned;

/// The most bytes a VPN body, list or plan may take on the way in.
pub const MAX_DECODE_BYTES: u64 = 64 * 1024;

fn options() -> impl Options {
    bincode::DefaultOptions::new()
        .with_fixint_encoding()
        .with_limit(MAX_DECODE_BYTES)
}

/// For what a peer sends (`Hello` bodies, open messages): trailing bytes are allowed, so a later
/// version may append fields.
pub fn decode_bounded<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, String> {
    options()
        .allow_trailing_bytes()
        .deserialize(bytes)
        .map_err(|err| err.to_string())
}

/// For what crosses the privilege boundary (a [`Plan`](crate::Plan)): every byte must be read.
pub fn decode_strict<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, String> {
    options()
        .reject_trailing_bytes()
        .deserialize(bytes)
        .map_err(|err| err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hostile_length_is_refused_without_allocating() {
        let bytes = u64::MAX.to_le_bytes();
        assert!(decode_bounded::<Vec<u8>>(&bytes).is_err());
        assert!(decode_strict::<Vec<u8>>(&bytes).is_err());
    }

    #[test]
    fn only_the_strict_reader_refuses_trailing_bytes() {
        let mut bytes = bincode::serialize(&vec![1u8, 2, 3]).unwrap();
        assert_eq!(decode_bounded::<Vec<u8>>(&bytes), Ok(vec![1, 2, 3]));
        assert_eq!(decode_strict::<Vec<u8>>(&bytes), Ok(vec![1, 2, 3]));
        bytes.push(0);
        assert_eq!(decode_bounded::<Vec<u8>>(&bytes), Ok(vec![1, 2, 3]));
        assert!(decode_strict::<Vec<u8>>(&bytes).is_err());
    }
}
