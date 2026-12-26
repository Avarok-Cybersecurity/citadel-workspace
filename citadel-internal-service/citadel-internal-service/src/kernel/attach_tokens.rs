//! Proofs that let a window re-attach to a session without the password.
//!
//! A password attach (`AttachSession` with `AttachProof::Password`) mints one,
//! and the browser keeps it sealed. Presenting it later proves the same thing
//! the password proved -- that this browser already showed it knows the
//! password for THIS session -- so a reload does not prompt again.
//!
//! A window that has the session can be given one too (`hold`), and it may have the session by a
//! claim, which shows nothing. So a token says whether the window it was given to had signed in:
//! one that had not joins the session, and is no sign-in (kernel/account_proof).
//!
//! A window that has the session can ask that it be held (`hold`): its token, once presented,
//! holds the session, which from then on goes to a token or the account's sign-in when no
//! window has it (requests/connection_management_hold.rs). The token is presented by the page
//! that stored it, so a page that closed before storing it left a session that is claimed as
//! before.
//!
//! The session keeps a hash of each token and never the token: logout, deregister or a server
//! give-up ends them all. A held session's hashes go with what is kept to sign it in again
//! (kernel/kept_sessions), so the session is held from the moment it is signed in again; a
//! token admitted that way joins, and is no sign-in. Random bytes from the OS, compared with
//! the same constant-time comparison as the credential fingerprint. Capped, oldest out, so a
//! caller that keeps attaching cannot grow the session without bound.

use crate::kernel::credential_fingerprint;
use sha2::{Digest, Sha256};
use std::collections::VecDeque;

/// Enough for a handful of browsers and profiles per account.
pub(crate) const MAX_TOKENS: usize = 8;
const TOKEN_BYTES: usize = 32;

struct Issued {
    /// `hash(token)`.
    hash: Vec<u8>,
    signed_in: bool,
    /// Presenting it holds the session (`hold`).
    holds: bool,
}

fn hash(token: &[u8]) -> Vec<u8> {
    Sha256::digest(token).to_vec()
}

#[derive(Default)]
pub(crate) struct AttachTokens {
    issued: VecDeque<Issued>,
    /// A token given by `hold` was presented, or the session was kept held (`kept_held`).
    held: bool,
}

impl AttachTokens {
    fn issue(&mut self, signed_in: bool, holds: bool) -> Option<Vec<u8>> {
        let mut token = vec![0u8; TOKEN_BYTES];
        getrandom::fill(&mut token).ok()?;
        self.keep(Issued {
            hash: hash(&token),
            signed_in,
            holds,
        });
        Some(token)
    }

    fn keep(&mut self, issued: Issued) {
        if self.issued.len() == MAX_TOKENS {
            let _oldest = self.issued.pop_front();
        }
        self.issued.push_back(issued);
    }

    /// A fresh token, or `None` if the OS has no randomness to give -- which
    /// the caller must treat as a failure, never as an empty token. `signed_in`: the window it is
    /// given to showed a secret of the account.
    pub(crate) fn mint(&mut self, signed_in: bool) -> Option<Vec<u8>> {
        self.issue(signed_in, false)
    }

    /// A fresh token for a window that has the session and asks that it be held. The session is
    /// held once the token is presented (`present`): the page presents it when it has stored it.
    /// `None` as `mint`.
    pub(crate) fn hold(&mut self, signed_in: bool) -> Option<Vec<u8>> {
        self.issue(signed_in, true)
    }

    pub(crate) fn is_held(&self) -> bool {
        self.held
    }

    fn issued_as(&self, presented: &[u8]) -> Option<&Issued> {
        let presented = hash(presented);
        // Every entry is compared, so the time taken does not say which matched.
        self.issued
            .iter()
            .fold(None, |found, issued| match credential_fingerprint::matches(
                Some(&issued.hash),
                Some(&presented),
            ) {
                true => Some(issued),
                false => found,
            })
    }

    /// `None` unless `presented` is one this session issued, and then whether it is a sign-in.
    #[cfg(test)]
    pub(crate) fn admits(&self, presented: &[u8]) -> Option<bool> {
        self.issued_as(presented).map(|issued| issued.signed_in)
    }

    /// `admits`, for a token a connection presents to join: one given by `hold` holds the
    /// session from here on.
    pub(crate) fn present(&mut self, presented: &[u8]) -> Option<bool> {
        let (signed_in, holds) = self
            .issued_as(presented)
            .map(|issued| (issued.signed_in, issued.holds))?;
        self.held |= holds;
        Some(signed_in)
    }

    /// The hashes of a held session's tokens, for what is kept to sign it in again; `None` for
    /// a session that is not held, of which nothing is kept.
    pub(crate) fn held_hashes(&self) -> Option<Vec<Vec<u8>>> {
        (self.held).then(|| {
            self.issued
                .iter()
                .map(|issued| issued.hash.clone())
                .collect()
        })
    }

    /// A session signed in again from what was kept of it: held as it was, by the tokens whose
    /// `hashes` were kept. Such a token joins, and is no sign-in: no window has shown anything
    /// since. No hashes kept (a record from before them, or a session that was not held): not
    /// held, and no token.
    pub(crate) fn kept_held(hashes: Option<Vec<Vec<u8>>>) -> Self {
        let mut tokens = Self::default();
        for hash in hashes
            .iter()
            .flatten()
            .filter(|hash| hash.len() == Sha256::output_size())
        {
            tokens.keep(Issued {
                hash: hash.clone(),
                signed_in: false,
                holds: true,
            });
        }
        tokens.held = !tokens.issued.is_empty();
        tokens
    }
}

#[cfg(test)]
#[path = "attach_tokens_tests.rs"]
mod tests;
