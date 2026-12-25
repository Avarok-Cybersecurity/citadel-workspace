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
//! In memory only, on the session: logout, deregister, a server give-up or an
//! agent restart ends them all. Random bytes from the OS, compared with the
//! same constant-time comparison as the credential fingerprint. Capped, oldest
//! out, so a caller that keeps attaching cannot grow the session without bound.

use crate::kernel::credential_fingerprint;
use std::collections::VecDeque;

/// Enough for a handful of browsers and profiles per account.
pub(crate) const MAX_TOKENS: usize = 8;
const TOKEN_BYTES: usize = 32;

struct Issued {
    token: Vec<u8>,
    signed_in: bool,
}

#[derive(Default)]
pub(crate) struct AttachTokens {
    issued: VecDeque<Issued>,
    /// A window that had the session asked that it be held (`hold`).
    held: bool,
}

impl AttachTokens {
    /// A fresh token, or `None` if the OS has no randomness to give -- which
    /// the caller must treat as a failure, never as an empty token. `signed_in`: the window it is
    /// given to showed a secret of the account.
    pub(crate) fn mint(&mut self, signed_in: bool) -> Option<Vec<u8>> {
        let mut token = vec![0u8; TOKEN_BYTES];
        getrandom::fill(&mut token).ok()?;
        if self.issued.len() == MAX_TOKENS {
            self.issued.pop_front();
        }
        self.issued.push_back(Issued {
            token: token.clone(),
            signed_in,
        });
        Some(token)
    }

    /// A fresh token for a window that has the session, which is held from here on: with no
    /// window, it goes to a connection presenting a token or the account's sign-in
    /// (requests/connection_management_hold.rs). `None` as `mint`, and the session is then
    /// not held.
    pub(crate) fn hold(&mut self, signed_in: bool) -> Option<Vec<u8>> {
        let token = self.mint(signed_in)?;
        self.held = true;
        Some(token)
    }

    pub(crate) fn is_held(&self) -> bool {
        self.held
    }

    /// `None` unless `presented` is one this session issued, and then whether it is a sign-in.
    pub(crate) fn admits(&self, presented: &[u8]) -> Option<bool> {
        let presented = presented.to_vec();
        // Every entry is compared, so the time taken does not say which matched.
        self.issued
            .iter()
            .fold(None, |found, issued| match credential_fingerprint::matches(
                Some(&issued.token),
                Some(&presented),
            ) {
                true => Some(issued.signed_in),
                false => found,
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_minted_token_is_admitted() {
        let mut tokens = AttachTokens::default();
        let token = tokens.mint(true).expect("randomness");
        assert_eq!(token.len(), TOKEN_BYTES);
        assert_eq!(tokens.admits(&token), Some(true));
    }

    #[test]
    fn a_token_this_session_never_issued_is_refused() {
        let mut tokens = AttachTokens::default();
        let token = tokens.mint(true).expect("randomness");
        let mut forged = token.clone();
        forged[0] ^= 1;
        assert_eq!(tokens.admits(&forged), None);
        assert_eq!(
            AttachTokens::default().admits(&token),
            None,
            "another session's token"
        );
    }

    #[test]
    fn a_token_of_a_window_that_never_signed_in_is_no_sign_in() {
        let mut tokens = AttachTokens::default();
        let claimed = tokens.hold(false).expect("randomness");
        let signed_in = tokens.hold(true).expect("randomness");
        assert_eq!(tokens.admits(&claimed), Some(false));
        assert_eq!(tokens.admits(&signed_in), Some(true));
    }

    #[test]
    fn an_empty_presentation_is_refused() {
        let mut tokens = AttachTokens::default();
        tokens.mint(true);
        assert_eq!(tokens.admits(&[]), None);
    }

    #[test]
    fn two_tokens_differ() {
        let mut tokens = AttachTokens::default();
        assert_ne!(tokens.mint(true), tokens.mint(true));
    }

    #[test]
    fn the_oldest_token_is_evicted_past_the_cap() {
        let mut tokens = AttachTokens::default();
        let first = tokens.mint(true).expect("randomness");
        for _ in 0..MAX_TOKENS {
            tokens.mint(true);
        }
        assert_eq!(tokens.admits(&first), None);
        assert_eq!(tokens.issued.len(), MAX_TOKENS);
    }
}
