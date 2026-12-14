//! Which devices an account has, as this agent knows them: what ILM sends every message to
//! (`DeviceDirectory`). Pure; `roster_io.rs` fills it.
//!
//! Two sources, both verified under the account's pinned identity:
//! - the account's admitted listing: the devices the workspace server lists for it whose
//!   published mailbox key verifies (certificate, device signature, revocation list), refreshed
//!   on a timer, when a device the listing lacks links, when the revocation list changes
//!   (kernel/multipath/admission.rs), when the server says the listing changed, and over each
//!   new session (listing_notice.rs);
//! - devices that presented a certificate on a link (kernel/p2p_kex). A compatibility source: a
//!   peer whose agent predates publishing at sign-in has no listing at all, and its devices are
//!   known only by linking.
//!
//! A device leaves only through the listing: revoked, or listed once and no longer. Never
//! because it is offline, and never because its link dropped: leaving withdraws every message
//! still queued for it. A revoked device is excluded even while it is linked.

use citadel_user::device_cert::DeviceId;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Roster {
    /// The newest admitted listing; `None` until one was fetched.
    pub listed: Option<BTreeSet<DeviceId>>,
    /// Every device any admitted listing named: one no longer listed has left.
    pub ever_listed: BTreeSet<DeviceId>,
    /// Devices that presented a verified certificate on a link (the compatibility source).
    pub linked: BTreeSet<DeviceId>,
    /// The newest verified revocation list's devices.
    pub revoked: BTreeSet<DeviceId>,
}

impl Roster {
    /// The account's devices, or `None` while nothing is known of them.
    pub(crate) fn devices(&self) -> Option<BTreeSet<DeviceId>> {
        if self.listed.is_none() && self.linked.is_empty() {
            return None;
        }
        let listed = self.listed.clone().unwrap_or_default();
        let unlisted: BTreeSet<DeviceId> = self.ever_listed.difference(&listed).copied().collect();
        let devices = listed
            .iter()
            .chain(self.linked.difference(&unlisted))
            .filter(|d| !self.revoked.contains(*d))
            .copied()
            .collect();
        Some(devices)
    }

    /// The devices with a mailbox: on the admitted listing, which only a published, verified
    /// mailbox key puts them on, and not revoked. A device known only by linking has none.
    pub(crate) fn mailboxes(&self) -> BTreeSet<DeviceId> {
        let listed = self.listed.clone().unwrap_or_default();
        listed.difference(&self.revoked).copied().collect()
    }

    /// Takes in a fresh admitted listing and the revocation list judged with it.
    pub(crate) fn listed(&mut self, devices: BTreeSet<DeviceId>, revoked: BTreeSet<DeviceId>) {
        self.ever_listed.extend(devices.iter().copied());
        self.listed = Some(devices);
        self.revoked = revoked;
    }

    /// A device presented a verified certificate on a link. Returns whether the listing lacks
    /// it, so the listing is worth fetching again.
    pub(crate) fn linked(&mut self, device: DeviceId) -> bool {
        self.linked.insert(device);
        !self
            .listed
            .as_ref()
            .is_some_and(|listed| listed.contains(&device))
    }
}

#[cfg(test)]
#[path = "roster_tests.rs"]
mod tests;
