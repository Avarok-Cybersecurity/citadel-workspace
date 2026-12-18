//! The identity a server resumes sessions under (reattach v3, Q7): the digest of its long-term
//! ML-DSA-65 server key, as the workspace's identity crate derives it (`citadel_identity::server_id`,
//! whose first ten bytes are the fingerprint people compare). The protocol treats it as opaque:
//! a server is told it, a client learns it at connect and keeps it with its session, and every
//! resume proof is bound to it, so a proof made for one server opens at no other.

use serde::{Deserialize, Serialize};

#[derive(Copy, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ServerId([u8; 32]);

impl ServerId {
    pub const fn new(digest: [u8; 32]) -> Self {
        Self(digest)
    }

    pub const fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl std::fmt::Debug for ServerId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ServerId(")?;
        self.0.iter().try_for_each(|byte| write!(f, "{byte:02x}"))?;
        write!(f, ")")
    }
}
