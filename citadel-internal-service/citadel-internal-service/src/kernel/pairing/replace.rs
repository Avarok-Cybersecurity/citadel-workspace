//! Whether a pairing may replace the copy of its account this device still holds.
//!
//! A device can keep an account it can no longer open: it was removed, or the account was
//! recovered elsewhere. The grant was sealed for this device by one that owns the account, after
//! two people compared codes, so it may take the old copy's place: the same account, on the same
//! server, with no session of it here (docs/DEVICE-IDENTITY.md). Pure; the caller reads the facts.

use crate::kernel::account_server::AccountServer;
use crate::kernel::identity::pin::Pin;
use citadel_identity::{fingerprint, MlDsa65Pk};

/// What this device holds under the CID the grant's username names.
pub(crate) struct Held {
    pub(crate) username: String,
    pub(crate) server: AccountServer,
    pub(crate) session: bool,
}

/// Whether the grant for `username` at `server` (canonical) may replace `held`.
pub(crate) fn may_replace(held: &Held, username: &str, server: &str) -> Result<(), String> {
    let holds = format!(
        "this device already holds an account named {}",
        held.username
    );
    if held.username != username {
        return Err(format!("{holds}, which is not {username}"));
    }
    if !crate::kernel::account_server::decide(&held.server, server) {
        return Err(format!("{holds}, on {}", held.server.as_requested()));
    }
    if held.session {
        return Err(format!(
            "{holds} and is signed in to it: sign out here first"
        ));
    }
    Ok(())
}

/// An account that pinned its server is replaced only while the server still has that key.
pub(crate) fn same_server_key(pin: &Pin, published: &MlDsa65Pk) -> Result<(), String> {
    if fingerprint(published) == pin.server_fp {
        return Ok(());
    }
    Err(format!(
        "this device already holds an account named {}, and {} no longer has the key it was \
         registered with",
        pin.handle, pin.domain
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_identity::{canonical_domain, ServerKey};

    const HERE: &str = "acme.example";

    fn held(username: &str, server: &str, session: bool) -> Held {
        Held {
            username: username.into(),
            server: AccountServer(server.into()),
            session,
        }
    }

    #[test]
    fn the_same_account_signed_out_is_replaced() {
        assert_eq!(may_replace(&held("ana", HERE, false), "ana", HERE), Ok(()));
    }

    /// Controls: drop each test from `may_replace` in turn.
    #[test]
    fn another_account_another_server_and_a_session_here_are_refused() {
        for (copy, why) in [
            (held("bob", HERE, false), "which is not ana"),
            (held("ana", "other.example", false), "on other.example"),
            (held("ana", HERE, true), "sign out here first"),
        ] {
            let refused = may_replace(&copy, "ana", HERE).unwrap_err();
            assert!(refused.contains(why), "{refused}");
            assert!(refused.contains("already holds an account"), "{refused}");
        }
    }

    /// Control: answer `Ok` from `same_server_key` whatever is published.
    #[test]
    fn a_pinned_server_that_changed_its_key_is_refused() {
        let key = |seed| ServerKey::from_seed(&[seed; 32]).public_key().clone();
        let pin = Pin {
            handle: "ana".into(),
            domain: canonical_domain(HERE).unwrap(),
            server_fp: fingerprint(&key(11)),
            server_pk: None,
            issued_at_s: None,
            id_fp: "3foriftckvpoy2rh".into(),
        };
        assert_eq!(same_server_key(&pin, &key(11)), Ok(()));
        let refused = same_server_key(&pin, &key(12)).unwrap_err();
        assert!(refused.contains("no longer has the key"), "{refused}");
    }
}
