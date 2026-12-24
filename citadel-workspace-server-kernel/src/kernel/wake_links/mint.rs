//! Storing a wake link: the kernel's own, for one recipient (`rules::decide_wake_link`).

use super::rules::decide_wake_link;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::secure_links::records::{LinkKind, LinkRecord};
use crate::kernel::secure_links::token::{digest_of, mint_token};
use crate::kernel::transaction::secure_links_store::LINKS_LOCK;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::secure_links::LinkGrant;

/// A wake link's token, which goes in the sealed notice and nowhere else, and its expiry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MintedWakeLink {
    pub token: String,
    pub expires_ms: u64,
}

/// Mint the link `recipient` opens `target` with, sent by `sender` at `now_ms`, living as long as
/// the kernel's `[wake]` says. It lists no owner's index and draws on no limit (W4); its expiry
/// bucket lists it, so the hourly purge removes it. A refused target is an `Err`: the kernel must
/// not send a notice it cannot link.
pub async fn mint_wake_link<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    sender: &str,
    recipient: &str,
    target: &str,
    now_ms: u64,
) -> Result<MintedWakeLink, NetworkError> {
    let policy = kernel
        .wake_policy()
        .ok_or_else(|| NetworkError::msg("This server has no [wake] policy"))?;
    let new =
        decide_wake_link(recipient, target, &policy.link, now_ms).map_err(NetworkError::msg)?;
    let token = mint_token()?;
    let record = LinkRecord {
        digest: digest_of(&token),
        id: uuid::Uuid::new_v4().to_string(),
        owner: sender.to_string(),
        target: target.to_string(),
        label: String::new(),
        grants: vec![LinkGrant::Members(vec![recipient.to_string()])],
        one_time: false,
        created_ms: now_ms,
        expires_ms: new.expires_ms,
        uses: 0,
        last_used_ms: None,
        from_pool: false,
        guests: Vec::new(),
        kind: LinkKind::Wake,
    };
    let _guard = LINKS_LOCK.lock().await;
    kernel
        .domain_operations
        .backend_tx_manager
        .insert_link(&record)
        .await?;
    Ok(MintedWakeLink {
        token,
        expires_ms: new.expires_ms,
    })
}
