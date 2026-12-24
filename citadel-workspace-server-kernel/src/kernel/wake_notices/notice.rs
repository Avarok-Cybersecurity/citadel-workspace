//! Notice v2 is `citadel_wake_notice`'s: one codec for the server that signs and the service worker
//! that checks (wake-notifications-decisions.md, "The signature"). This is the server's side of it:
//! a member's wake and a mailbox catch-up, each signed for one device with `signer`'s wake key.

use super::signer::WakeSigningKey;
pub use citadel_wake_notice::{Notice, NoticeBody, NoticeRefused};
use citadel_workspace_types::wake_notices::WakeKind;

/// A member's wake kind as the notice carries it.
pub fn notice_kind(kind: WakeKind) -> citadel_wake_notice::WakeKind {
    match kind {
        WakeKind::Basic => citadel_wake_notice::WakeKind::Basic,
        WakeKind::Persistent => citadel_wake_notice::WakeKind::Persistent,
        WakeKind::Call => citadel_wake_notice::WakeKind::Call,
    }
}

/// `notice` and its signature by `key`, as the device receives it.
pub fn sign(notice: &Notice, key: &WakeSigningKey) -> Result<Vec<u8>, String> {
    notice.sign(|message| key.sign(message))
}
