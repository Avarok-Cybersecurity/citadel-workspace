//! What the server keeps about a username belongs to one registration of it. When the account is
//! deregistered, or the name turns out to be held by a later registration, those records go
//! (`forget`), so a new registration starts as any new member does.
//!
//! Only two things remove records: the account was deregistered, or somebody holds the name now
//! whose account is another registration. That an account is not found is neither. It is noted
//! (`RegistrationState::MissingAt`), and tells an account that was only out of sight from one
//! registered afterwards. Until then the name confers nothing without a session (`stands`).
//!
//! `settle` runs when an account connects (before its session is served), before an administrator
//! adds one, and for every member when the server starts. A start removes only what a
//! deregistration began to: that is marked before the first record goes.

#[cfg(test)]
mod app_standing_tests;
mod forget;
mod forget_apps;
#[cfg(test)]
mod forget_apps_tests;
#[cfg(test)]
mod missing_tests;
#[cfg(test)]
mod test_support;
#[cfg(test)]
mod tests;
mod verdict;

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::command_processor::app_policy_people::drop_rules_without_a_person;
use crate::kernel::transaction::registrations_store::{RecordedRegistration, RegistrationState};
use citadel_logging::{error, info, warn};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_types::user::username_to_cid;
use citadel_workspace_types::GroupMessage;
use std::collections::BTreeSet;
use verdict::{registered_by, theirs, verdict, Verdict, When};

/// Serialises every check and what follows from it.
static REGISTRATIONS_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Make the records about `username` those of the account that holds the name now.
pub(crate) async fn settle<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<(), NetworkError> {
    settle_when(kernel, username, When::Served).await
}

async fn settle_when<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
    when: When,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    // Without a node there is no account store, and so no registration.
    if backend.is_test_mode() {
        return Ok(());
    }
    let _guard = REGISTRATIONS_LOCK.lock().await;
    let since = backend.account_since(username).await?;
    let now_ms = crate::kernel::external_apps::now_ms()?;
    settle_as(kernel, username, since, when, now_ms).await
}

/// `settle_when`, given when the account was registered and the server's clock.
async fn settle_as<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
    since: Option<String>,
    when: When,
    now_ms: u64,
) -> Result<(), NetworkError> {
    let recorded = state_of(kernel, username).await?;
    let next = match verdict(recorded.as_ref(), since.as_deref(), when)? {
        Verdict::Keep => return Ok(()),
        // Of a name nothing is kept about there is nothing to tell apart later.
        Verdict::Note if !people_kept(kernel).await?.contains(username) => return Ok(()),
        Verdict::Note => {
            warn!(target: "citadel", "[ACCOUNTS] No account was found for the member {username}; their records are kept");
            RegistrationState::MissingAt { at_ms: now_ms }
        }
        Verdict::Record => match since {
            Some(since) => RegistrationState::Since(since),
            None => return Ok(()),
        },
        Verdict::Forget => return forget_for(kernel, username, since).await,
    };
    record(kernel, username, next).await
}

/// Remove the earlier registration's records, then record the present account, if there is one.
async fn forget_for<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
    since: Option<String>,
) -> Result<(), NetworkError> {
    forget::forget(kernel, username).await?;
    info!(target: "citadel", "[ACCOUNTS] The records of an earlier registration of {username} are gone");
    match since {
        Some(since) => record(kernel, username, RegistrationState::Since(since)).await,
        None => Ok(()),
    }
}

async fn state_of<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<Option<RegistrationState>, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let recorded = backend
        .recorded_registration(username_to_cid(username))
        .await?;
    Ok(recorded.map(|recorded| recorded.state))
}

async fn record<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
    state: RegistrationState,
) -> Result<(), NetworkError> {
    let username = username.to_string();
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend
        .save_recorded_registration(&RecordedRegistration { username, state })
        .await
}

/// Whether what `username` was given may be acted on where they have no session: only while the
/// account it was given to is there. Asks the account store each time, by primary key.
pub(crate) async fn stands<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<bool, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let recorded = state_of(kernel, username).await?;
    // Without a node there is no account store: the record is all there is.
    if backend.is_test_mode() {
        return Ok(matches!(recorded, None | Some(RegistrationState::Since(_))));
    }
    let since = backend.account_since(username).await?;
    theirs(recorded.as_ref(), since.as_deref())
}

/// Account `cid` was deregistered. What fails here is done at the next start or connection.
pub(crate) async fn deregistered<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
) {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let done = async {
        let _guard = REGISTRATIONS_LOCK.lock().await;
        match backend.recorded_registration(cid).await? {
            Some(recorded) => {
                let since = backend.account_since(&recorded.username).await?;
                deregistered_as(kernel, recorded, since).await
            }
            // Nobody of that number was ever a member; rules may still name them.
            None => drop_rules_without_a_person(kernel, "", Some(cid)).await,
        }
    };
    if let Err(e) = done.await {
        error!(target: "citadel", "[ACCOUNTS] The records of deregistered account {cid} are not all gone: {e:?}");
    }
}

/// `deregistered`, given what was recorded and who holds the name by now.
async fn deregistered_as<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    recorded: RecordedRegistration,
    since: Option<String>,
) -> Result<(), NetworkError> {
    let gone = match recorded.state {
        // The name was taken again, and settled, before this was heard of.
        RegistrationState::Since(ref recorded) if Some(recorded) == since.as_ref() => return Ok(()),
        RegistrationState::Since(recorded) => Some(recorded),
        RegistrationState::Deregistered { since } => since,
        RegistrationState::MissingAt { .. } => None,
    };
    let mark = RegistrationState::Deregistered { since: gone };
    record(kernel, &recorded.username, mark).await?;
    forget_for(kernel, &recorded.username, since).await
}

/// `settle_when` for everyone something is kept of. One that fails is settled when it connects.
pub(crate) async fn settle_everyone<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(), NetworkError> {
    for username in people_kept(kernel).await? {
        if let Err(e) = settle_when(kernel, &username, When::Start).await {
            error!(target: "citadel", "[ACCOUNTS] {username}'s registration was not settled: {e:?}");
        }
    }
    Ok(())
}

/// The members, and those a rule about apps names.
async fn people_kept<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<BTreeSet<String>, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut people: BTreeSet<String> = backend.get_all_users().await?.into_keys().collect();
    if let Some(policy) = backend.app_policy().await? {
        people.extend(policy.members.into_keys());
    }
    Ok(people)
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
        Some(since) => registered_by(message.timestamp, &since),
        None => Ok(false),
    }
}
