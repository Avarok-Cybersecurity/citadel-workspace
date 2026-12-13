//! `ListSurfaceChoices`: which surfaces the installers of the caller's installs turned off. A
//! separate answer, so a page that predates surface choices never reads a field it would refuse.

use super::apps::{finish, Answer, Caller};
use super::apps_member::installs_for;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::apps_surfaces::SurfaceChoice;

pub(super) async fn list_surface_choices<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
) -> Answer {
    let step = async {
        let backend = &kernel.domain_operations.backend_tx_manager;
        let mut choices = Vec::new();
        for install in installs_for(kernel, caller).await? {
            if let Some(surfaces) = backend.surface_choice(&install.id).await? {
                choices.push(SurfaceChoice {
                    install_id: install.id,
                    surfaces,
                });
            }
        }
        Ok(AppsResponse::SurfaceChoices { choices })
    };
    finish(step.await)
}
