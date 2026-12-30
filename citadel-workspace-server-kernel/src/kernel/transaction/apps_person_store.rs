//! Deleting what the workspace's apps hold for one person, in every app and scope: their own
//! namespaces, what they authored on a node, and whole stores that were theirs alone. The caller
//! holds `APPS_LOCK`.

use super::BackendTransactionManager;
use crate::kernel::apps::storage::{KvIndex, Namespace, StorageRoot};
use crate::kernel::apps::storage_authored::roster_after;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::apps::InstallScope;
use std::collections::BTreeSet;

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn purge_app_data_of(&self, username: &str) -> Result<(), NetworkError> {
        let roots = self.storage_roots().await?;
        if let Some(scope_key) = InstallScope::SelfOnly(username.to_string()).scope_key() {
            // A store outlives an uninstall that kept it. A root is filed by a digest, so the
            // apps it may belong to are those the log of installs names.
            let apps: BTreeSet<String> = self
                .apps_audit()
                .await?
                .into_iter()
                .map(|entry| entry.app_id)
                .collect();
            for app_id in apps {
                let scope_key = scope_key.clone();
                let root = StorageRoot { app_id, scope_key };
                if roots.contains(&root.id()) {
                    self.purge_app_storage(&root).await?;
                }
            }
        }
        let nodes: Vec<String> = self.get_all_nodes().await?.into_keys().collect();
        for root_id in roots {
            self.purge_person_in(root_id, username, &nodes).await?;
        }
        Ok(())
    }

    async fn purge_person_in(
        &self,
        root_id: String,
        username: &str,
        nodes: &[String],
    ) -> Result<(), NetworkError> {
        let mut ledger = self.ledger_of(&root_id).await?;
        let own = StorageRoot::namespace_id_in(&root_id, &Namespace::User(username.to_string()));
        let mut changed = ledger.namespaces.contains_key(&own);
        if changed {
            self.purge_kv(&own).await?;
            ledger.namespaces.remove(&own);
        }
        for node in nodes {
            let namespace = Namespace::NodeAuthored {
                node: node.clone(),
                author: username.to_string(),
            };
            let authored = StorageRoot::namespace_id_in(&root_id, &namespace);
            if !ledger.namespaces.contains_key(&authored) {
                continue;
            }
            self.purge_kv(&authored).await?;
            ledger.namespaces.remove(&authored);
            changed = true;
            let roster_id = StorageRoot::roster_id_in(&root_id, node);
            let roster = self.kv_index(&roster_id).await?;
            if let Some(next) = roster_after(&roster, username, &KvIndex::default()) {
                self.save_kv_index(&roster_id, &next).await?;
                if next.keys.is_empty() {
                    ledger.namespaces.remove(&roster_id);
                }
            }
        }
        if changed {
            self.save_ledger_of(root_id, &ledger).await?;
        }
        Ok(())
    }
}
