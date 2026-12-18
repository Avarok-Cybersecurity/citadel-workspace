//! What a v3 client keeps of its session's resumption, in memory only (F5): the server it resumes
//! under, the chain link it answers next, and the signing half of the session's resume key. Lost
//! with the process, as the session's ratchet is.

use super::chain::Challenge;
use super::transcript::SigningKey;
use super::wire::ResumeSigScheme;
use crate::proto::link::ResponderId;

pub(crate) struct ClientResume {
    pub(crate) server: ResponderId,
    /// The index of `link`.
    pub(crate) n: u64,
    pub(crate) link: Challenge,
    pub(crate) scheme: ResumeSigScheme,
    pub(crate) signing: SigningKey,
}

impl ClientResume {
    /// Link `n` replaces the one answered, once a resume over it committed.
    pub(crate) fn advance(&mut self, n: u64, link: Challenge) {
        self.n = n;
        self.link = link;
    }
}
