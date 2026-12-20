//! The identity a resumable link's responder resumes it under (reattach v3, Q7): the digest of the
//! responder's long-term ML-DSA-65 identity key. For a C2S link that is the server's key, as the
//! workspace's identity crate derives it (`citadel_identity::server_id`, whose first ten bytes are
//! the fingerprint people compare); for a P2P link, the peer's pinned account identity key
//! (`peer::kex_auth`). The protocol treats it as opaque: the responder is told it, the resumer
//! learns it when the link is made and keeps it with the link, and every resume proof is bound to
//! it, so a proof made for one responder opens at no other.

use serde::{Deserialize, Serialize};

#[derive(Copy, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ResponderId([u8; 32]);

/// A C2S link's responder id: its server's.
pub type ServerId = ResponderId;

impl ResponderId {
    pub const fn new(digest: [u8; 32]) -> Self {
        Self(digest)
    }

    /// The id of the responder whose encoded ML-DSA-65 identity key is `pk`.
    pub fn of_identity_key(pk: &[u8]) -> Self {
        Self(citadel_identity_digest::identity_digest(pk))
    }

    pub const fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl std::fmt::Debug for ResponderId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ResponderId(")?;
        self.0.iter().try_for_each(|byte| write!(f, "{byte:02x}"))?;
        write!(f, ")")
    }
}
