//! How often an invitation to a group may wake someone. An acknowledgement ends a wake's batch
//! (wake.rs), which is right for messages but would let anyone keep waking a person with no
//! message to show for it: invite, withdraw, invite again. So an invitation wakes a member once
//! for each group, and at most [`MAX_INVITE_WAKES`] times in all, in any [`INVITE_WAKE_WINDOW_MS`].
//! One that may not wake anybody is still delivered, like any invitation, when they next open the
//! app. Messages are not limited by this.
//!
//! Kept in the account's store, or signing in again would start the count afresh.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub(crate) const INVITE_WAKE_WINDOW_MS: u64 = 24 * 60 * 60 * 1000;

/// Three groups in a day is a busy start in a workspace; a fourth invitation waits for the app.
pub(crate) const MAX_INVITE_WAKES: usize = 3;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Woke {
    group: String,
    at_ms: u64,
}

/// Whom this account's invitations woke, about which group, and when.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct InviteWakes {
    by_member: BTreeMap<u64, Vec<Woke>>,
}

impl InviteWakes {
    /// Whether an invitation to `group` may wake `member` now.
    pub(crate) fn allows(&self, member: u64, group: &str, now_ms: u64) -> bool {
        let recent = || {
            let woke = self.by_member.get(&member).into_iter().flatten();
            woke.filter(|w| is_recent(w, now_ms))
        };
        // One wake for several invitations is one time (`woke`).
        let times: BTreeSet<u64> = recent().map(|w| w.at_ms).collect();
        times.len() < MAX_INVITE_WAKES && recent().all(|w| w.group != group)
    }

    /// `member` was woken while invitations to `groups` waited: that wake was theirs.
    pub(crate) fn woke(&mut self, member: u64, groups: &[String], now_ms: u64) {
        self.by_member.retain(|_, woke| {
            woke.retain(|w| is_recent(w, now_ms));
            !woke.is_empty()
        });
        for group in groups {
            let woke = self.by_member.entry(member).or_default();
            woke.retain(|w| w.group != *group);
            woke.push(Woke {
                group: group.clone(),
                at_ms: now_ms,
            });
        }
    }
}

fn is_recent(woke: &Woke, now_ms: u64) -> bool {
    now_ms.saturating_sub(woke.at_ms) < INVITE_WAKE_WINDOW_MS
}
