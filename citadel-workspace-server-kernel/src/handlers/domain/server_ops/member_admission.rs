//! Who may be added, and by whom: asked before anything about the name is looked at.

use super::async_domain_server_ops::AsyncDomainServerOperations;
use crate::handlers::domain::async_ops::AsyncPermissionOperations;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::Permission;

impl<R: Ratchet + Send + Sync + 'static> AsyncDomainServerOperations<R> {
    /// Refuse unless `admin_id` may add members to `domain_id` and `user_id_to_add` is an account.
    pub async fn ensure_may_add(
        &self,
        admin_id: &str,
        user_id_to_add: &str,
        domain_id: &str,
    ) -> Result<(), NetworkError> {
        // Asked as the permission, not as the role, so the gate is what
        // `GetUserPermissions` reports: any role holding AddUsers, within the
        // workspace whose role it is.
        if !self
            .check_entity_permission(admin_id, domain_id, Permission::AddUsers)
            .await?
        {
            return Err(NetworkError::msg(
                "Permission denied: AddUsers is required to manage members",
            ));
        }

        // Only a registered account may be admitted. Adding mints a `User` for a
        // name it has never seen, so a typo in the dialog became a
        // phantom member with a role. Asked after AddUsers, so the refusal does
        // not tell an unprivileged caller which usernames exist.
        if !self
            .backend_tx_manager
            .account_is_registered(user_id_to_add)
            .await?
        {
            return Err(NetworkError::msg(format!(
                "No account named '{user_id_to_add}' exists on this workspace"
            )));
        }
        Ok(())
    }
}
