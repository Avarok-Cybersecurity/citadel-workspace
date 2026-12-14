//! Which account each live connection belongs to, keyed by session CID.
//!
//! Command handling learns the actor from the per-connection task, but
//! `NodeResult::ObjectTransferHandle` arrives on a different branch of the
//! event loop and carries only a session CID. Without this map a file transfer
//! cannot be attributed to a user, and so cannot be authorised.
//!
//! A CID is permanent per account, so every reconnection of an account reuses
//! it. When a client reconnects, the SDK clears the old session and the new
//! one's `ConnectSuccess` is handled at once, but the old connection's task
//! only notices its channel has closed some milliseconds later -- after the new
//! connection has attributed the CID. Removing by CID alone let that late
//! teardown erase the live connection's attribution, and every transfer it made
//! from then on was declined as "account None". Each attribution therefore
//! carries the generation it was made in, and ending a connection removes only
//! its own.
//!
//! Several devices of one account are signed in at once, each its own
//! connection on the account's CID (`docs/MULTI-DEVICE-SESSIONS.md`). So a CID
//! holds every live connection's generation, and stays attributed until the
//! last of them ends.

use parking_lot::RwLock;
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;

#[derive(Default)]
struct Attributions {
    next_generation: u64,
    /// Each CID's account and the generations of its live connections.
    by_cid: HashMap<u64, (String, BTreeSet<u64>)>,
}

/// The CID-to-account map, shared by every clone of the kernel.
#[derive(Clone, Default)]
pub struct ConnectedAccounts {
    inner: Arc<RwLock<Attributions>>,
}

impl ConnectedAccounts {
    /// Attributes `cid` to `user_id` until the returned guard is dropped, beside
    /// any other live connection on the same CID.
    pub fn attribute(&self, cid: u64, user_id: String) -> CidAttribution {
        let mut attributions = self.inner.write();
        let generation = attributions.next_generation;
        attributions.next_generation = generation.wrapping_add(1);
        let entry = attributions
            .by_cid
            .entry(cid)
            .or_insert_with(|| (user_id.clone(), BTreeSet::new()));
        entry.0 = user_id;
        let _ = entry.1.insert(generation);
        CidAttribution {
            accounts: self.clone(),
            cid,
            generation,
        }
    }

    /// The account the live connection on `cid` belongs to, if there is one.
    pub fn account_of(&self, cid: u64) -> Option<String> {
        self.inner
            .read()
            .by_cid
            .get(&cid)
            .map(|(user_id, _)| user_id.clone())
    }
}

/// Removes a connection's attribution when its task ends.
///
/// A `Drop` guard rather than a line at the end of the loop, because the task
/// has several exits (stream closed, send error, cancellation) and a stale
/// attribution is worse than none: the next connection on that CID would
/// otherwise inherit the previous one's authorisation.
pub struct CidAttribution {
    accounts: ConnectedAccounts,
    cid: u64,
    generation: u64,
}

impl CidAttribution {
    /// This connection's generation: unique among every connection the kernel has attributed.
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// Whether this is its CID's only live connection: what ends with it is the
    /// account's, not one device's.
    pub fn is_last(&self) -> bool {
        matches!(
            self.accounts.inner.read().by_cid.get(&self.cid),
            Some((_, live)) if live.len() == 1 && live.contains(&self.generation)
        )
    }
}

impl Drop for CidAttribution {
    fn drop(&mut self) {
        let mut attributions = self.accounts.inner.write();
        let emptied = match attributions.by_cid.get_mut(&self.cid) {
            Some((_, live)) => {
                let _ = live.remove(&self.generation);
                live.is_empty()
            }
            None => false,
        };
        if emptied {
            let _ = attributions.by_cid.remove(&self.cid);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::ConnectedAccounts;

    const CID: u64 = 17_906_379_098_809_987_879;

    #[test]
    fn a_connection_is_attributed_while_it_lives() {
        let accounts = ConnectedAccounts::default();
        let connection = accounts.attribute(CID, "alice".to_string());
        assert_eq!(accounts.account_of(CID).as_deref(), Some("alice"));
        drop(connection);
        assert_eq!(accounts.account_of(CID), None);
    }

    /// The CI failure, in order: the reconnection attributes the CID, then the
    /// connection it replaced finishes tearing down.
    #[test]
    fn an_old_connection_ending_late_leaves_the_new_one_attributed() {
        let accounts = ConnectedAccounts::default();
        let old = accounts.attribute(CID, "alice".to_string());
        let new = accounts.attribute(CID, "alice".to_string());
        drop(old);
        assert_eq!(
            accounts.account_of(CID).as_deref(),
            Some("alice"),
            "the replaced connection's teardown erased the live connection's account"
        );
        drop(new);
        assert_eq!(accounts.account_of(CID), None);
    }

    /// Two devices of one account: neither is the last while the other lives,
    /// and the account stays attributed until both have ended. Control: keep one
    /// generation per CID again -> the laptop ending first unattributes the phone.
    #[test]
    fn a_cid_stays_attributed_until_its_last_device_ends() {
        let accounts = ConnectedAccounts::default();
        let laptop = accounts.attribute(CID, "alice".to_string());
        let phone = accounts.attribute(CID, "alice".to_string());
        assert!(!laptop.is_last() && !phone.is_last());
        drop(laptop);
        assert_eq!(accounts.account_of(CID).as_deref(), Some("alice"));
        assert!(
            phone.is_last(),
            "the phone is now the account's only connection"
        );
        drop(phone);
        assert_eq!(accounts.account_of(CID), None);
    }

    #[test]
    fn an_old_connection_ending_first_leaves_the_new_one_attributed() {
        let accounts = ConnectedAccounts::default();
        let old = accounts.attribute(CID, "alice".to_string());
        drop(old);
        let _new = accounts.attribute(CID, "alice".to_string());
        assert_eq!(accounts.account_of(CID).as_deref(), Some("alice"));
    }

    #[test]
    fn other_cids_are_untouched() {
        let accounts = ConnectedAccounts::default();
        let _alice = accounts.attribute(CID, "alice".to_string());
        let bob = accounts.attribute(CID + 1, "bob".to_string());
        drop(bob);
        assert_eq!(accounts.account_of(CID).as_deref(), Some("alice"));
        assert_eq!(accounts.account_of(CID + 1), None);
    }
}
