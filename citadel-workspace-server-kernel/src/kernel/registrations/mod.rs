//! What the server keeps about a username belongs to one registration of it. When the account is
//! deregistered, or the name turns out to be held by a later registration, those records go
//! (`forget`), so a new registration starts as any new member does.
//!
//! `settle` is the one place this is decided. It runs when an account is deregistered, when one
//! connects (before its session is served), before an administrator adds one, and for every member
//! when the server starts. The registration is recorded only after the records are gone, so a
//! server stopped halfway does the rest at its next start, or at the next connection.

mod forget;
mod forget_apps;
#[cfg(test)]
mod forget_apps_tests;
#[cfg(test)]
mod test_support;
#[cfg(test)]
mod tests;

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::registrations_store::RecordedRegistration;
use citadel_logging::{error, info};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_types::user::username_to_cid;
use citadel_workspace_types::GroupMessage;

/// Serialises every check and what follows from it.
static REGISTRATIONS_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Verdict {
    /// The records are this registration's.
    Keep,
    /// Nothing says whose the records are: they are the present account's.
    Record,
    /// The records are of a registration that is gone.
    Forget,
}

/// What follows from the registration `recorded` and the account there is now. Pure.
fn verdict(recorded: Option<&RecordedRegistration>, since: Option<&str>) -> Verdict {
    match (recorded, since) {
        (Some(recorded), since) if recorded.since.as_deref() == since => Verdict::Keep,
        (None, Some(_)) => Verdict::Record,
        _ => Verdict::Forget,
    }
}

/// Make the records about `username` those of the account that holds the name now.
pub(crate) async fn settle<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    // Without a node there is no account store, and so no registration.
    if backend.is_test_mode() {
        return Ok(());
    }
    let _guard = REGISTRATIONS_LOCK.lock().await;
    let since = backend.account_since(username).await?;
    settle_as(kernel, username, since).await
}

/// `settle`, given when the account was registered.
async fn settle_as<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
    since: Option<String>,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let recorded = backend
        .recorded_registration(username_to_cid(username))
        .await?;
    match verdict(recorded.as_ref(), since.as_deref()) {
        Verdict::Keep => return Ok(()),
        Verdict::Record => {}
        Verdict::Forget => {
            forget::forget(kernel, username).await?;
            info!(target: "citadel", "[ACCOUNTS] The records of an earlier registration of {username} are gone");
        }
    }
    let username = username.to_string();
    backend
        .save_recorded_registration(&RecordedRegistration { username, since })
        .await
}

/// Account `cid` was deregistered. What fails here is done at the next start or connection.
pub(crate) async fn deregistered<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
) {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let settled = async {
        match backend.recorded_registration(cid).await? {
            Some(recorded) => settle(kernel, &recorded.username).await,
            None => Ok(()),
        }
    };
    if let Err(e) = settled.await {
        error!(target: "citadel", "[ACCOUNTS] The records of deregistered account {cid} are not all gone: {e:?}");
    }
}

/// `settle` for every member there is a record of. One that fails is settled when it connects.
pub(crate) async fn settle_everyone<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    for username in backend.get_all_users().await?.into_keys() {
        if let Err(e) = settle(kernel, &username).await {
            error!(target: "citadel", "[ACCOUNTS] {username}'s registration was not settled: {e:?}");
        }
    }
    Ok(())
}

/// Whether `message`, sent at `sent_ms`, is of the registration made at `since`. Pure.
fn sent_since(sent_ms: u64, since: &str) -> Result<bool, NetworkError> {
    let since = chrono::DateTime::parse_from_rfc3339(since)
        .map_err(|e| NetworkError::msg(format!("'{since}' is not a registration time: {e}")))?;
    Ok(i128::from(sent_ms) >= i128::from(since.timestamp_millis()))
}

/// Whether `username`'s account wrote `message`: its name is on it, and the account was
/// registered by then.
pub(crate) async fn wrote<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
    message: &GroupMessage,
) -> Result<bool, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    if message.sender_id != username || backend.is_test_mode() {
        return Ok(message.sender_id == username);
    }
    match backend.account_since(username).await? {
        Some(since) => sent_since(message.timestamp, &since),
        None => Ok(false),
    }
}
