//! Opaque handles (contract formats §3): a prefix naming the kind and 32 random bytes in
//! base64url (16 for a client id). Stored only as the hex SHA3-256 of the whole handle, so a read
//! of the store yields nothing usable.

use crate::codec::{base64url_decode, base64url_encode, sha3_256};

pub const HANDLE_RANDOM_BYTES: usize = 32;
const CLIENT_ID_RANDOM_BYTES: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HandleKind {
    ClientId,
    Attempt,
    Ticket,
    Code,
    Access,
    Refresh,
}

impl HandleKind {
    pub fn prefix(self) -> &'static str {
        match self {
            Self::ClientId => "cwa_",
            Self::Attempt => "cwp_",
            Self::Ticket => "cwk_",
            Self::Code => "cwc_",
            Self::Access => "cwt_",
            Self::Refresh => "cwr_",
        }
    }

    /// How many CSPRNG bytes a handle of this kind carries.
    pub fn random_bytes(self) -> usize {
        match self {
            Self::ClientId => CLIENT_ID_RANDOM_BYTES,
            _ => HANDLE_RANDOM_BYTES,
        }
    }

    /// Whether `text` has this kind's shape. A client id's body is any 22 base64url characters,
    /// so a reserved id like the default app's is one too.
    pub fn matches(self, text: &str) -> bool {
        let Some(body) = text.strip_prefix(self.prefix()) else {
            return false;
        };
        let chars = (self.random_bytes() * 8).div_ceil(6);
        body.len() == chars
            && body
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            && (self == Self::ClientId || base64url_decode(body).is_ok())
    }
}

/// A handle of `kind` from `random` (the caller's CSPRNG output); `None` for the wrong length.
pub fn mint_handle(kind: HandleKind, random: &[u8]) -> Option<String> {
    (random.len() == kind.random_bytes())
        .then(|| format!("{}{}", kind.prefix(), base64url_encode(random)))
}

/// What a handle is stored under: lower-case hex SHA3-256 of the whole handle.
pub fn handle_digest(handle: &str) -> String {
    sha3_256(&[handle.as_bytes()])
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_minted_handle_has_its_kinds_shape_and_no_other() {
        let code = mint_handle(HandleKind::Code, &[7u8; 32]).unwrap();
        assert!(HandleKind::Code.matches(&code));
        assert!(!HandleKind::Access.matches(&code));
        let client = mint_handle(HandleKind::ClientId, &[1u8; 16]).unwrap();
        assert!(HandleKind::ClientId.matches(&client));
        assert!(HandleKind::ClientId.matches("cwa_pq-oauth_default_app00"));
        assert!(mint_handle(HandleKind::Code, &[0u8; 16]).is_none());
        assert!(!HandleKind::Code.matches("cwc_short"));
    }

    #[test]
    fn the_digest_is_not_the_handle() {
        let code = mint_handle(HandleKind::Code, &[9u8; 32]).unwrap();
        let digest = handle_digest(&code);
        assert_eq!(digest.len(), 64);
        assert!(!digest.contains(&code[4..]));
        assert_ne!(
            digest,
            handle_digest(&mint_handle(HandleKind::Code, &[8u8; 32]).unwrap())
        );
    }
}
