//! Whether a notice is sent, pure (docs/plans/wake-notifications.md §4, owner decision W7). The
//! command gathers the facts and stores the counters this returns; nothing here does I/O.
//!
//! In order: a sender without `SendWakeNotice` is refused; then the pair's and the sender's
//! limits are checked and spent; then the recipient's rule decides whether anything goes out.
//! The limits are spent before the rule is read, so a sender cannot tell a recipient who muted
//! them from one with no device, by the answer or by the rate.

use super::config::WakeLimits;
use citadel_workspace_types::wake_notices::{WakeFrom, WakePrefs};
use serde::{Deserialize, Serialize};

pub const HOUR_MS: u64 = 60 * 60 * 1000;
pub const SEND_DENIED: &str = "Permission denied: SendWakeNotice required";
pub const NOT_TO_YOURSELF: &str = "A notice is for someone else";

/// Notices one sender may still send one recipient now, and when it was last refilled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PairBucket {
    pub tokens: u32,
    pub refilled_at_ms: u64,
}

/// What one sender sent in the hour that began at `started_ms`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SenderWindow {
    pub started_ms: u64,
    pub sent: u32,
}

pub struct WakeFacts<'a> {
    pub sender: &'a str,
    pub sender_may_send: bool,
    pub recipient: &'a str,
    /// A member whose devices may be woken (`push_targets::may_register_push`).
    pub recipient_may_be_woken: bool,
    pub prefs: &'a WakePrefs,
    pub pair: Option<PairBucket>,
    pub window: Option<SenderWindow>,
    pub now_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WakeDecision {
    Refused(&'static str),
    RateLimited {
        retry_after_ms: u64,
    },
    /// Counted, and nothing sent.
    NotDelivered {
        pair: PairBucket,
        window: SenderWindow,
    },
    Send {
        pair: PairBucket,
        window: SenderWindow,
    },
}

/// `pair` refilled to `now_ms`: one token per `refill_ms`, at most `burst`.
pub fn refilled(pair: Option<PairBucket>, limits: &WakeLimits, now_ms: u64) -> PairBucket {
    let Some(pair) = pair else {
        return PairBucket {
            tokens: limits.per_pair_burst,
            refilled_at_ms: now_ms,
        };
    };
    let gained = now_ms.saturating_sub(pair.refilled_at_ms) / limits.per_pair_refill_ms;
    let tokens = u64::from(pair.tokens).saturating_add(gained);
    if tokens >= u64::from(limits.per_pair_burst) {
        return PairBucket {
            tokens: limits.per_pair_burst,
            refilled_at_ms: now_ms,
        };
    }
    PairBucket {
        tokens: u32::try_from(tokens).unwrap_or(limits.per_pair_burst),
        refilled_at_ms: pair.refilled_at_ms + gained * limits.per_pair_refill_ms,
    }
}

/// The sender's hour as it stands at `now_ms`: a new one once the last is over.
pub fn current_window(window: Option<SenderWindow>, now_ms: u64) -> SenderWindow {
    match window {
        Some(w) if now_ms < w.started_ms.saturating_add(HOUR_MS) => w,
        _ => SenderWindow {
            started_ms: now_ms,
            sent: 0,
        },
    }
}

/// Whether `prefs` take a notice from `sender`.
pub fn prefs_admit(prefs: &WakePrefs, sender: &str) -> bool {
    if prefs.muted.iter().any(|m| m == sender) {
        return false;
    }
    match prefs.wake_from {
        WakeFrom::Workspace => true,
        WakeFrom::AllowedOnly => prefs.allowed.iter().any(|a| a == sender),
        WakeFrom::Nobody => false,
    }
}

pub fn decide(facts: &WakeFacts<'_>, limits: &WakeLimits) -> WakeDecision {
    if facts.sender == facts.recipient {
        return WakeDecision::Refused(NOT_TO_YOURSELF);
    }
    if !facts.sender_may_send {
        return WakeDecision::Refused(SEND_DENIED);
    }
    let now = facts.now_ms;
    let pair = refilled(facts.pair, limits, now);
    let window = current_window(facts.window, now);
    if window.sent >= limits.per_sender_per_hour {
        return WakeDecision::RateLimited {
            retry_after_ms: window.started_ms + HOUR_MS - now,
        };
    }
    if pair.tokens == 0 {
        return WakeDecision::RateLimited {
            retry_after_ms: pair.refilled_at_ms + limits.per_pair_refill_ms - now,
        };
    }
    let pair = PairBucket {
        tokens: pair.tokens - 1,
        ..pair
    };
    let window = SenderWindow {
        sent: window.sent + 1,
        ..window
    };
    if facts.recipient_may_be_woken && prefs_admit(facts.prefs, facts.sender) {
        WakeDecision::Send { pair, window }
    } else {
        WakeDecision::NotDelivered { pair, window }
    }
}

/// What the server keeps for one sender: their hour, and the pairs still short of a full burst.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SenderRecord {
    pub window: Option<SenderWindow>,
    pub pairs: std::collections::BTreeMap<String, PairBucket>,
}

impl SenderRecord {
    pub fn empty() -> Self {
        Self {
            window: None,
            pairs: std::collections::BTreeMap::new(),
        }
    }

    /// The record after a counted notice to `recipient`, keeping only the pairs that have not
    /// refilled by `now_ms`: a full pair is the same as none, so the record holds only recent ones.
    pub fn after(
        mut self,
        recipient: &str,
        pair: PairBucket,
        window: SenderWindow,
        limits: &WakeLimits,
        now_ms: u64,
    ) -> Self {
        self.pairs.insert(recipient.to_string(), pair);
        self.pairs
            .retain(|_, p| refilled(Some(*p), limits, now_ms).tokens < limits.per_pair_burst);
        self.window = Some(window);
        self
    }
}
