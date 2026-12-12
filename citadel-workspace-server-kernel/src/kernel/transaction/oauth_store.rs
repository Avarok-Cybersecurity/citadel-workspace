//! pq-oauth's I/O (`kernel::external_apps::records`): the registry, members' grants, handles by
//! digest, refresh families, the expiry index and the audit. Nothing is decided here.
//!
//! Every read-modify-write is made under `OAUTH_LOCK`, which the caller takes: a code must be read
//! and burnt, and a refresh token rotated, with nobody else between.

use super::BackendTransactionManager;
use crate::kernel::external_apps::records::{
    family_key, grants_key, handle_key, AuditLog, ExpiryIndex, GrantRecord, HandleRecord,
    RefreshFamily, Registry, AUDIT_CAP, AUDIT_KEY, DEFAULT_SEEDED_KEY, EXPIRY_KEY, REGISTRY_KEY,
};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps_protocol::ExternalAppAuditEntry;

/// Serialises every pq-oauth read-modify-write.
pub(crate) static OAUTH_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn oauth_registry(&self) -> Result<Registry, NetworkError> {
        Ok(self.backend_get(REGISTRY_KEY).await?.unwrap_or_default())
    }

    pub(crate) async fn save_oauth_registry(
        &self,
        registry: &Registry,
    ) -> Result<(), NetworkError> {
        self.backend_save(REGISTRY_KEY, registry).await
    }

    /// Whether the default app was ever seeded: once seeded, an administrator's deletion stands.
    pub(crate) async fn oauth_default_seeded(&self) -> Result<bool, NetworkError> {
        Ok(self
            .backend_get::<bool>(DEFAULT_SEEDED_KEY)
            .await?
            .unwrap_or(false))
    }

    pub(crate) async fn mark_oauth_default_seeded(&self) -> Result<(), NetworkError> {
        self.backend_save(DEFAULT_SEEDED_KEY, &true).await
    }

    pub(crate) async fn oauth_grants(
        &self,
        user_id: &str,
    ) -> Result<Vec<GrantRecord>, NetworkError> {
        Ok(self
            .backend_get(&grants_key(user_id))
            .await?
            .unwrap_or_default())
    }

    pub(crate) async fn save_oauth_grants(
        &self,
        user_id: &str,
        grants: &[GrantRecord],
    ) -> Result<(), NetworkError> {
        if grants.is_empty() {
            return self.backend_delete(&grants_key(user_id)).await;
        }
        self.backend_save(&grants_key(user_id), &grants).await
    }

    pub(crate) async fn oauth_handle(
        &self,
        digest: &str,
    ) -> Result<Option<HandleRecord>, NetworkError> {
        self.backend_get(&handle_key(digest)).await
    }

    /// Stores `record` under `digest`, and indexes it for the purge when it expires.
    pub(crate) async fn put_oauth_handle(
        &self,
        digest: &str,
        record: &HandleRecord,
    ) -> Result<(), NetworkError> {
        self.backend_save(&handle_key(digest), record).await?;
        if let Some(expires) = record.expires_at_s() {
            let mut index: ExpiryIndex = self.backend_get(EXPIRY_KEY).await?.unwrap_or_default();
            index.push((expires, digest.to_string()));
            self.backend_save(EXPIRY_KEY, &index).await?;
        }
        Ok(())
    }

    /// Rewrites a stored handle's record in place; its expiry is already indexed.
    pub(crate) async fn save_oauth_handle(
        &self,
        digest: &str,
        record: &HandleRecord,
    ) -> Result<(), NetworkError> {
        self.backend_save(&handle_key(digest), record).await
    }

    pub(crate) async fn delete_oauth_handle(&self, digest: &str) -> Result<(), NetworkError> {
        self.backend_delete(&handle_key(digest)).await
    }

    pub(crate) async fn oauth_family(
        &self,
        id: &str,
    ) -> Result<Option<RefreshFamily>, NetworkError> {
        self.backend_get(&family_key(id)).await
    }

    pub(crate) async fn save_oauth_family(
        &self,
        family: &RefreshFamily,
    ) -> Result<(), NetworkError> {
        self.backend_save(&family_key(&family.family_id), family)
            .await
    }

    pub(crate) async fn delete_oauth_family(&self, id: &str) -> Result<(), NetworkError> {
        self.backend_delete(&family_key(id)).await
    }

    /// Removes at most `batch` handles expired as of `now_s`, and the family of an expired current
    /// refresh token; returns how many expired remain.
    pub(crate) async fn purge_oauth_handles(
        &self,
        now_s: u64,
        batch: usize,
    ) -> Result<usize, NetworkError> {
        let mut index: ExpiryIndex = self.backend_get(EXPIRY_KEY).await?.unwrap_or_default();
        index.sort();
        let expired = index.iter().take_while(|(at, _)| *at <= now_s).count();
        let removing = expired.min(batch);
        for (_, digest) in index.drain(..removing) {
            if let Some(HandleRecord::Refresh { family_id, .. }) =
                self.oauth_handle(&digest).await?
            {
                self.backend_delete(&family_key(&family_id)).await?;
            }
            self.backend_delete(&handle_key(&digest)).await?;
        }
        self.backend_save(EXPIRY_KEY, &index).await?;
        Ok(expired - removing)
    }

    pub(crate) async fn oauth_audit(&self) -> Result<AuditLog, NetworkError> {
        Ok(self.backend_get(AUDIT_KEY).await?.unwrap_or_default())
    }

    pub(crate) async fn append_oauth_audit(
        &self,
        entry: ExternalAppAuditEntry,
    ) -> Result<(), NetworkError> {
        let mut log = self.oauth_audit().await?;
        log.push(entry);
        if log.len() > AUDIT_CAP {
            let excess = log.len() - AUDIT_CAP;
            log.drain(..excess);
        }
        self.backend_save(AUDIT_KEY, &log).await
    }
}
