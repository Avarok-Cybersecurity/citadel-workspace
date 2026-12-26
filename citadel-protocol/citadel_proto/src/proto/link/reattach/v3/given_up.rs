//! The resumes a client gave up on. A client keeps the digest of every resume it sent over its
//! current link; the next resume over that link names them, and so does its acknowledgement of a
//! link a rekey sent. Once the link is consumed, the server refuses exactly those frames as stale.
//! Any other valid proof over a consumed link is a second holder of the session's keys
//! (`admission`).
//!
//! A digest is of one whole frame ([`frame::resume_digest`](super::frame::resume_digest)), which
//! holds a fresh `path_nonce` from the operating system, so nobody names a frame without having
//! seen it. Digests are kept in memory only, and never logged.

use crate::constants::{protocol_version_at_least, GIVEN_UP_SINCE};
use citadel_io::NetworkError;

/// The most resumes one frame names. A heal makes fewer attempts over one link.
pub(crate) const MAX_GIVEN_UP: usize = 8;

/// SHA3-256 of a resume's frame, every byte after its magic.
pub(crate) type FrameDigest = [u8; 32];

const DIGEST_LEN: usize = std::mem::size_of::<FrameDigest>();

/// Whether a peer at `version` reads the resumes a frame names. Only such a peer is sent any: one
/// before it reads a frame that names some as one whose proof does not open.
pub(crate) fn named_to(version: Option<u32>) -> bool {
    protocol_version_at_least(version, GIVEN_UP_SINCE)
}

/// Up to [`MAX_GIVEN_UP`] digests, oldest first. Unused places are zero, so two equal lists
/// compare equal.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) struct GivenUp {
    len: u8,
    digests: [FrameDigest; MAX_GIVEN_UP],
}

impl Default for GivenUp {
    fn default() -> Self {
        Self::EMPTY
    }
}

impl std::fmt::Debug for GivenUp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "GivenUp({} named)", self.len)
    }
}

impl GivenUp {
    /// A list that names nothing.
    pub(crate) const EMPTY: Self = Self {
        len: 0,
        digests: [[0; DIGEST_LEN]; MAX_GIVEN_UP],
    };

    pub(crate) fn is_empty(&self) -> bool {
        self.len == 0
    }

    pub(crate) fn digests(&self) -> &[FrameDigest] {
        &self.digests[..usize::from(self.len)]
    }

    /// Adds `digest` as the newest. A full list loses its oldest, which is then named nowhere:
    /// should that frame arrive late, the server ends the session.
    pub(crate) fn push(&mut self, digest: FrameDigest) {
        let mut len = usize::from(self.len);
        if len == MAX_GIVEN_UP {
            self.digests.copy_within(1.., 0);
            len -= 1;
        }
        self.digests[len] = digest;
        self.len = len as u8 + 1;
    }

    /// The list as a frame, a proof and a signature carry it: nothing when it is empty, otherwise
    /// its count in one byte, then each digest.
    pub(crate) fn encoded(&self) -> Vec<u8> {
        let named = self.digests();
        let mut bytes = Vec::with_capacity(1 + named.len() * DIGEST_LEN);
        if !named.is_empty() {
            bytes.push(self.len);
            named
                .iter()
                .for_each(|digest| bytes.extend_from_slice(digest));
        }
        bytes
    }

    /// Reads what [`Self::encoded`] wrote, and nothing else: a count of zero, a count past
    /// [`MAX_GIVEN_UP`], and a length that is not the count's are each refused. Nothing is
    /// allocated.
    pub(crate) fn decode(bytes: &[u8]) -> Result<Self, NetworkError> {
        let Some((&count, digests)) = bytes.split_first() else {
            return Ok(Self::default());
        };
        let named = usize::from(count);
        if named == 0 || named > MAX_GIVEN_UP || digests.len() != named * DIGEST_LEN {
            return Err(NetworkError::msg(
                "a resume names the resumes it gave up on in a form this node does not read",
            ));
        }
        let mut list = Self::default();
        for digest in digests.as_chunks::<DIGEST_LEN>().0 {
            list.push(*digest);
        }
        Ok(list)
    }
}

#[cfg(test)]
#[path = "given_up_tests.rs"]
mod tests;
