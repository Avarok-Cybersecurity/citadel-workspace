//! "Allow…" on the page: a person the package did not authorise asks, and an administrator of
//! this computer answers in the system's own prompt (06 §6.2). Linux's; on macOS the approval is
//! the system's settings'.

use citadel_internal_service_types::vpn::{VpnAction, VpnFailureReason};
use citadel_internal_service_types::{InternalServiceRequest, VpnSupport};

use super::support::Reading;

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) enum Approval {
    Given,
    Closed,
    Refused,
    CannotAsk,
    /// A prompt is already open, from this window or another. One is enough.
    AlreadyAsking,
    Failed,
}

/// Whether `request` is that ask, and there is something to ask for.
pub(crate) fn is_for(request: &InternalServiceRequest, reading: Reading) -> bool {
    reading.approval_helps
        && matches!(
            request,
            InternalServiceRequest::VpnAct {
                action: VpnAction::PrepareHelper,
                ..
            }
        )
}

/// What the page is told, from what was `asked` and the support read after it: an approval that
/// did not make the helper answer is a failure, never a silent return to the same button.
pub(crate) fn outcome(asked: Approval, now: VpnSupport) -> Result<(), VpnFailureReason> {
    match asked {
        Approval::Given if now == VpnSupport::NeedsHelper => Err(VpnFailureReason::Unavailable),
        Approval::Given | Approval::AlreadyAsking => Ok(()),
        Approval::Closed => Err(VpnFailureReason::HelperPromptClosed),
        Approval::Refused => Err(VpnFailureReason::HelperNotAllowed),
        Approval::CannotAsk => Err(VpnFailureReason::HelperCannotAsk),
        Approval::Failed => Err(VpnFailureReason::Unavailable),
    }
}

#[cfg(target_os = "linux")]
pub(crate) async fn ask() -> Approval {
    use citadel_vpn_helper_client::approval::{ask, Asked};
    static ASKING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let Ok(_asking) = ASKING.try_lock() else {
        return Approval::AlreadyAsking;
    };
    let why = match crate::rt::spawn_blocking(ask).await {
        Ok(Asked::Allowed) => return Approval::Given,
        Ok(Asked::Closed) => return Approval::Closed,
        Ok(Asked::Refused) => return Approval::Refused,
        Ok(Asked::CannotAsk) => return Approval::CannotAsk,
        Ok(Asked::Failed(why)) => why,
        Err(why) => why.to_string(),
    };
    log::warn!(target: "citadel", "[VPN] asking an administrator to allow VPN failed: {why}");
    Approval::Failed
}

/// Never reached: no other system's helper says that an approval helps.
#[cfg(not(target_os = "linux"))]
pub(crate) async fn ask() -> Approval {
    Approval::Failed
}

#[cfg(test)]
#[path = "helper_approval_tests.rs"]
mod tests;
