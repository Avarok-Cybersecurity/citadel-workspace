//! A notice told to the recipient's live sessions (`LiveSessionWake`): each agent signed in as the
//! recipient raises it as a native notice and shows the message text it already holds from the
//! sender (sender text D, wake-notifications-decisions.md). The frame is the C2S channel's, which
//! already authenticates the server, and carries no content (`citadel_multipath::server::wake`).
//! The live sessions are the mailbox's: the queues that reach each one.

use crate::kernel::mailbox::KernelMailbox;
use citadel_multipath::server::{WakeArrived, WakeStyle};
use citadel_multipath::Cid;
use citadel_workspace_types::wake_notices::WakeKind;

pub fn style_of(kind: WakeKind) -> WakeStyle {
    match kind {
        WakeKind::Basic => WakeStyle::Basic,
        WakeKind::Persistent => WakeStyle::Persistent,
        WakeKind::Call => WakeStyle::Call,
    }
}

/// The wake one sender sent: who, by name, how it asks to be shown, and its link.
pub struct LiveWake<'a> {
    pub sender_cid: u64,
    pub sender_name: &'a str,
    pub kind: WakeKind,
    pub token: &'a str,
    pub expires_at_ms: u64,
}

/// `wake`, told to every live session signed in as `to`; how many took it.
pub fn tell(mailbox: &KernelMailbox, to: &str, wake: &LiveWake<'_>) -> usize {
    let frame = WakeArrived {
        sender: Cid(wake.sender_cid),
        sender_name: wake.sender_name.to_string(),
        style: style_of(wake.kind),
        token: wake.token.to_string(),
        expires_at_ms: wake.expires_at_ms,
    }
    .encode();
    mailbox.tell_user(to, &frame)
}
