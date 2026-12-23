//! `ClaimNewFeatures`: whether an account is still to be shown the current "What's new" set.
//!
//! The kernel keeps, per account CID, the last set version it answered `show_update: true` for.
//! The first ask after the set changes is answered true and records the version before it is
//! answered; every later ask, from any session, browser or device of that account, is false. A
//! version, not a flag: a new set needs no reset, and a restart with the same set shows nothing.
//! The records live in the server's backend (`transaction/new_features_store.rs`), a SQL file
//! natively and the Durable Object's storage for a hosted tenant, both behind the same backend.

use citadel_workspace_types::WorkspaceProtocolResponse;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

/// Where each account's last shown version is kept.
#[async_trait::async_trait]
pub trait SeenNewFeatures: Send + Sync {
    /// The version `cid` was last shown; `None` if never.
    async fn seen(&self, cid: u64) -> Result<Option<u32>, String>;
    async fn record(&self, cid: u64, version: u32) -> Result<(), String>;
}

/// Shown unless the account was last shown exactly `current`.
pub fn show_update(seen: Option<u32>, current: u32) -> bool {
    seen != Some(current)
}

/// The accounts' last shown versions as this server has read or written them, shared across
/// kernel clones. One lock for every claim, held across the store's read and write, so two
/// sessions of one account asking at once cannot both be answered true.
#[derive(Clone, Default)]
pub struct NewFeaturesLedger {
    seen: Arc<Mutex<HashMap<u64, u32>>>,
}

impl NewFeaturesLedger {
    /// Whether `cid` is to be shown `current`; when it is, `current` is stored first, so an
    /// answer of true is never given twice for one version.
    pub async fn claim(
        &self,
        store: &dyn SeenNewFeatures,
        cid: u64,
        current: u32,
    ) -> Result<bool, String> {
        let mut seen = self.seen.lock().await;
        let last = match seen.get(&cid) {
            Some(version) => Some(*version),
            None => store.seen(cid).await?,
        };
        let show = show_update(last, current);
        if show {
            store.record(cid, current).await?;
        }
        seen.insert(cid, current);
        Ok(show)
    }
}

/// The answer to `ClaimNewFeatures` from session `requester_cid`.
pub async fn answer(
    ledger: &NewFeaturesLedger,
    store: &dyn SeenNewFeatures,
    requester_cid: Option<u64>,
    current: u32,
) -> WorkspaceProtocolResponse {
    let Some(cid) = requester_cid else {
        return WorkspaceProtocolResponse::Error(
            "ClaimNewFeatures needs a session: there is no account to answer for".to_string(),
        );
    };
    match ledger.claim(store, cid, current).await {
        Ok(show_update) => WorkspaceProtocolResponse::NewFeatures { show_update },
        Err(why) => WorkspaceProtocolResponse::Error(format!(
            "whether there is anything new could not be read or recorded: {why}"
        )),
    }
}
