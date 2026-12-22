//! Whether a wake link may be made, pure. `mint` gathers nothing: the recipient and target come
//! from the notice the kernel admitted, and the policy from `[wake]`.

use crate::kernel::secure_links::rules::validate_name;
use crate::kernel::secure_links::target::validate_target;
use crate::kernel::wake_notices::config::WakeLinkPolicy;

/// A wake link `mint` may store, less its token, id and digest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewWakeLink {
    pub expires_ms: u64,
}

/// The link for `recipient` to `target`, made at `now_ms`, or why not. The target is checked here
/// as for any link, and again by `Resolve` when it is opened.
pub fn decide_wake_link(
    recipient: &str,
    target: &str,
    policy: &WakeLinkPolicy,
    now_ms: u64,
) -> Result<NewWakeLink, String> {
    validate_name(recipient)?;
    validate_target(target)?;
    let expires_ms = now_ms
        .checked_add(policy.link_ttl_ms)
        .ok_or_else(|| "The server clock is out of range".to_string())?;
    Ok(NewWakeLink { expires_ms })
}
