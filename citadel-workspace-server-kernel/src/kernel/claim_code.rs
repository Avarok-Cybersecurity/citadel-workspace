//! Replacing the claim code of a hosted workspace nobody has claimed yet.
//!
//! The claim code is the root workspace's master password: whoever presents it first becomes the
//! Owner. A hosting control plane that has checked its creator may ask for another one while the
//! workspace is unowned. "Unowned" is read and the password replaced under the lock a claim holds
//! from its password check to writing the owner, so a claim and a replacement never both succeed
//! with the old code, and exactly one code is valid at any time.

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::WORKSPACE_ROOT_ID;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use sha2::{Digest, Sha256};

/// The root workspace's claim, as the host is told it. The password itself never leaves: its
/// SHA-256 is what the control plane keeps, and enough for the host to know which it is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClaimState {
    /// The root workspace has not been created yet: the node is still starting.
    Absent,
    Unclaimed {
        password_sha256: String,
    },
    Claimed {
        password_sha256: String,
    },
}

impl<R: Ratchet + Send + Sync + 'static> AsyncWorkspaceServerKernel<R> {
    pub async fn claim_state(&self) -> Result<ClaimState, NetworkError> {
        let _claims = self
            .domain_operations
            .backend_tx_manager
            .lock_workspaces()
            .await;
        self.claim_state_locked().await
    }

    /// Makes `code` the claim code if the workspace is unclaimed. Answers the state as it is
    /// after: `Claimed` or `Absent` mean nothing was changed.
    pub async fn replace_claim_code(&self, code: &str) -> Result<ClaimState, NetworkError> {
        if code.is_empty() {
            return Err(NetworkError::msg("a claim code cannot be empty"));
        }
        let backend = &self.domain_operations.backend_tx_manager;
        let _claims = backend.lock_workspaces().await;
        if let ClaimState::Unclaimed { .. } = self.claim_state_locked().await? {
            backend
                .set_workspace_password(WORKSPACE_ROOT_ID, code)
                .await?;
        }
        self.claim_state_locked().await
    }

    async fn claim_state_locked(&self) -> Result<ClaimState, NetworkError> {
        let backend = &self.domain_operations.backend_tx_manager;
        let Some(root) = backend.get_workspace(WORKSPACE_ROOT_ID).await? else {
            return Ok(ClaimState::Absent);
        };
        let Some(password) = backend.get_workspace_password(WORKSPACE_ROOT_ID).await? else {
            return Ok(ClaimState::Absent);
        };
        let password_sha256 = hex::encode(Sha256::digest(password.as_bytes()));
        Ok(
            if root.owner_id == crate::kernel::async_kernel::UNASSIGNED_OWNER {
                ClaimState::Unclaimed { password_sha256 }
            } else {
                ClaimState::Claimed { password_sha256 }
            },
        )
    }
}
