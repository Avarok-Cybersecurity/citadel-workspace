//! How long the cache waits on, believes and reuses an answer (`reuse_until`).

use super::WorkspaceRelays;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How long an unanswered question is waited on. On the dial path: a server that cannot answer
/// costs a connect this much once, and then `REFUSAL_REMEMBERED` passes before it is asked again.
pub const ANSWER_TIMEOUT: Duration = Duration::from_secs(3);
/// How long "nothing for you", or no answer at all, is believed.
pub const REFUSAL_REMEMBERED: Duration = Duration::from_secs(60);
/// A grant is asked for again once this share of its lifetime has passed.
const REFRESH_AT_PERCENT: u64 = 80;

/// Until when a grant fetched at `now` is reused.
pub(crate) fn reuse_until(grant: &Option<WorkspaceRelays>, now: SystemTime) -> SystemTime {
    let Some(grant) = grant else {
        return now + REFUSAL_REMEMBERED;
    };
    let now_s = now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let lifetime = grant.expires_at.saturating_sub(now_s);
    now + Duration::from_secs(lifetime * REFRESH_AT_PERCENT / 100)
}

/// Whether `grant`'s credentials still work at `now`.
pub(crate) fn unexpired(grant: &WorkspaceRelays, now: SystemTime) -> bool {
    now.duration_since(UNIX_EPOCH)
        .is_ok_and(|d| d.as_secs() < grant.expires_at)
}
