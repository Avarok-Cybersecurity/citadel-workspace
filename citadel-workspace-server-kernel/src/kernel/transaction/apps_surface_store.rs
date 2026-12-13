//! The I/O of installers' surface choices (`apps_surfaces::chosen_surfaces`): one record per
//! install that turned some declared surface off, removed with the install. Nothing is decided
//! here; writes are made under `APPS_LOCK` with the install they belong to.
//!
//! - `citadel_workspace.apps.surfaces.<install id>`: the surfaces turned on.

use super::BackendTransactionManager;
use crate::kernel::apps::records::PREFIX;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::apps_surfaces::AppSurface;

pub(crate) fn surfaces_key(install_id: &str) -> String {
    format!("{PREFIX}surfaces.{install_id}")
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn surface_choice(
        &self,
        install_id: &str,
    ) -> Result<Option<Vec<AppSurface>>, NetworkError> {
        self.backend_get(&surfaces_key(install_id)).await
    }

    pub(crate) async fn save_surface_choice(
        &self,
        install_id: &str,
        surfaces: &[AppSurface],
    ) -> Result<(), NetworkError> {
        self.backend_save(&surfaces_key(install_id), &surfaces)
            .await
    }
}
