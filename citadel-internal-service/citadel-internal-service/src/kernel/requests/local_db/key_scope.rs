//! Whose a key of the shared store is.
//!
//! The store of account 0 holds the saved accounts and the page's sign-in records, and records
//! of one account, each under a key that names it. A record of one account belongs to that
//! account: a window reads, writes, lists and clears it while its connection is attached to
//! that account's session. This is the one place a key is classified; every LocalDB request for
//! the shared store asks it (shared_store.rs).

use crate::kernel::conversations::store::PAGINATED_PREFIX;
use crate::kernel::store_keys::conversation_owner;
use std::collections::HashSet;

/// Records kept under `{prefix}{account}` or `{prefix}{account}_…`: the agent's own (unsent
/// lists, requeue markers, preferences, the mute) and the page's two contact-request lists.
const OWNED_BY_NUMBER_AFTER: &[&str] = &[
    "ilm_unsent_",
    "ilm_requeue_done_",
    "ilm_pending_scan_done_",
    "ilm_pending_scan_peers_",
    "agent_account_preferences_",
    "agent_account_muted_",
    "pending_peer_requests_",
    "outgoing_peer_requests_",
];

/// Records whose key carries an account number and whose scope is shared: the page's sign-in
/// records, which hold a username and a preference and no credential.
const SHARED_THOUGH_NUMBERED: &[&str] = &["sign-in/v2/"];

/// A conversation whose key names its peer and no owner. No window is given it.
const OWNER_NOT_IN_KEY: &[&str] = &[PAGINATED_PREFIX];

/// A document kept here, whose value names the two accounts it is between.
const OWNERS_IN_VALUE: &[&str] = &["live_doc_"];

/// Records of every account in one value: contact-request lists and a list of documents. Read,
/// and not written.
const READ_ONLY: &[&str] = &[
    "pending_peer_requests",
    "outgoing_peer_requests",
    "live_doc_index",
];

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub(crate) enum KeyScope {
    /// Any window's.
    Shared,
    /// Any window reads it; none writes it.
    SharedReadOnly,
    /// One account's.
    Owned(u64),
    /// Read by the accounts its value names; written by none.
    NamedInValue,
    /// One account's by its content, or possibly: no window's.
    Unattributed,
}

impl KeyScope {
    /// The scope for a log line, without the account.
    pub(crate) fn kind(self) -> &'static str {
        match self {
            KeyScope::Shared => "shared",
            KeyScope::SharedReadOnly => "read-only",
            KeyScope::Owned(_) => "another account's",
            KeyScope::NamedInValue => "named in its value",
            KeyScope::Unattributed => "unattributed",
        }
    }
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub(crate) enum Use {
    Read,
    Write,
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub(crate) enum Answer {
    Allowed,
    Refused,
    /// Allowed to a connection attached to an account the stored value names.
    IfNamedInValue,
}

/// The scope of `key` in the shared store. `local_accounts` are the accounts this agent holds: a
/// key of no known shape that carries one of their numbers is not taken for shared.
pub(crate) fn key_scope(key: &str, local_accounts: &HashSet<u64>) -> KeyScope {
    if let Some(owner) = conversation_owner(key) {
        return KeyScope::Owned(owner);
    }
    for prefix in OWNED_BY_NUMBER_AFTER {
        if let Some(rest) = key.strip_prefix(prefix) {
            let number = rest.split('_').next().unwrap_or_default();
            return match number.parse() {
                Ok(owner) => KeyScope::Owned(owner),
                Err(_) => KeyScope::Unattributed,
            };
        }
    }
    if READ_ONLY.contains(&key) {
        return KeyScope::SharedReadOnly;
    }
    if OWNER_NOT_IN_KEY.iter().any(|p| key.starts_with(p)) {
        return KeyScope::Unattributed;
    }
    if OWNERS_IN_VALUE.iter().any(|p| key.starts_with(p)) {
        return KeyScope::NamedInValue;
    }
    if SHARED_THOUGH_NUMBERED.iter().any(|p| key.starts_with(p)) {
        return KeyScope::Shared;
    }
    if numbers_in(key).any(|n| local_accounts.contains(&n)) {
        return KeyScope::Unattributed;
    }
    KeyScope::Shared
}

/// Whether a window whose connection `is_attached` to an account's session may make `this_use`
/// of a key with `scope`.
pub(crate) fn window_may(
    scope: KeyScope,
    this_use: Use,
    is_attached: impl Fn(u64) -> bool,
) -> Answer {
    let allowed = |yes: bool| {
        if yes {
            Answer::Allowed
        } else {
            Answer::Refused
        }
    };
    match (scope, this_use) {
        (KeyScope::Shared, _) => Answer::Allowed,
        (KeyScope::SharedReadOnly, this_use) => allowed(this_use == Use::Read),
        (KeyScope::Owned(owner), _) => allowed(is_attached(owner)),
        (KeyScope::NamedInValue, Use::Read) => Answer::IfNamedInValue,
        (KeyScope::NamedInValue, Use::Write) | (KeyScope::Unattributed, _) => Answer::Refused,
    }
}

/// The two accounts a stored document is between: `metadata.peerCid` and
/// `metadata.creatorCid` of its JSON. A value that is not such a document names nobody.
pub(crate) fn accounts_named_in(value: &[u8]) -> Vec<u64> {
    let Ok(document) = serde_json::from_slice::<serde_json::Value>(value) else {
        return Vec::new();
    };
    ["peerCid", "creatorCid"]
        .iter()
        .filter_map(|field| match &document["metadata"][field] {
            serde_json::Value::String(text) => text.parse().ok(),
            number => number.as_u64(),
        })
        .collect()
}

/// `key` for a log line: its letters and punctuation with every run of digits as `#`, and no
/// more than its first 48 characters, so the line shows the shape and never a number or a value.
pub(crate) fn shape_of(key: &str) -> String {
    let mut shape = String::new();
    let mut in_number = false;
    for c in key.chars().take(48) {
        if c.is_ascii_digit() {
            if !in_number {
                shape.push('#');
            }
            in_number = true;
        } else {
            in_number = false;
            shape.push(if c.is_ascii_alphabetic() || "_-/:.".contains(c) {
                c
            } else {
                '?'
            });
        }
    }
    shape
}

/// Every run of decimal digits in `key` that is a number an account could have.
fn numbers_in(key: &str) -> impl Iterator<Item = u64> + '_ {
    key.split(|c: char| !c.is_ascii_digit())
        .filter_map(|digits| digits.parse().ok())
}

#[cfg(test)]
#[path = "key_scope_tests.rs"]
mod tests;
