//! What the workspace's members are told when an apps answer changes something they hold:
//! the installs a page runs (`InstallsChanged`, so its zones read them again) or the answers the
//! kernel would give about two members (`PeerAnswersChanged`, so their pages drop the
//! `AuthorizePeer` answers they hold). Both notices are content-free: which install, whose consent
//! and whom a member blocked are not anyone else's to read, and each page asks again for what it
//! may see. The caller is answered as before, and its session is told as well: the kernel sees
//! all of a member's windows as that one session (the agent attaches them to one cid), so
//! skipping it would leave the member's other windows on installs and `AuthorizePeer` answers the
//! change has just replaced. The window that asked hears it twice, which re-reads once more. Pure.

use citadel_workspace_types::apps_responses::AppsResponse;

/// The notice every session gets for `answer`, if it changed anything they hold.
pub(super) fn notice_for(answer: &AppsResponse) -> Option<AppsResponse> {
    match answer {
        AppsResponse::Installed { .. }
        | AppsResponse::Uninstalled { .. }
        | AppsResponse::Updated { .. }
        | AppsResponse::RolledBack { .. }
        | AppsResponse::Consented { .. } => Some(AppsResponse::InstallsChanged),
        AppsResponse::GroupChatMemberSet { install_ids, .. } if !install_ids.is_empty() => {
            Some(AppsResponse::InstallsChanged)
        }
        AppsResponse::DisabledForMe { .. }
        | AppsResponse::PeerConsentForMe { .. }
        | AppsResponse::PeerBlockedForMe { .. } => Some(AppsResponse::PeerAnswersChanged),
        _ => None,
    }
}
