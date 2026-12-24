//! The host capability that delivers signed notices to a member's devices. The kernel decides and
//! signs; delivering needs the devices' push subscriptions, which only the host holds (the tenant
//! object, through Web Push; or the recipient's live agent sessions). A kernel built with none
//! answers that the server sends no notices: no default sender, no silent success (PCND).

use citadel_workspace_types::wake_notices::WakeKind;
use std::sync::Arc;

/// One device's signed notice (`notice::NoticeV2::sign`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeviceNotice {
    pub device_id: String,
    pub notice: Vec<u8>,
}

/// Why the host delivered nothing, in words fit to log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WakeHostRefused(pub String);

#[async_trait::async_trait]
pub trait WakeNoticeSender: Send + Sync {
    /// The devices of `user_id` a notice can reach now.
    async fn devices(&self, user_id: &str) -> Result<Vec<String>, WakeHostRefused>;
    /// Deliver each device its notice. `kind` sets the urgency (Persistent and Call are high).
    async fn send(
        &self,
        user_id: &str,
        kind: WakeKind,
        notices: Vec<DeviceNotice>,
    ) -> Result<(), WakeHostRefused>;
}

/// The capability as the kernel holds it: absent unless the host passed one.
pub type WakeNoticeSenderHandle = Option<Arc<dyn WakeNoticeSender>>;

pub const NOT_CONFIGURED: &str = "this workspace server does not send notices";
