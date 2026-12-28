//! `Publishing` requests: a node's page for people outside the workspace.
//!
//! Its draft is kept apart from the node's internal page and is the only thing a release is made
//! of. `EditPublishPage` sees and saves the draft, `PublishPage` publishes, restores and takes
//! down; both are asked at the node itself, so a grant above it covers it. Only the workspace's
//! own page has one so far (`path_of`).

mod publish;

use crate::handlers::domain::async_ops::AsyncPermissionOperations;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::deployment::static_page::{content_hash, StaticPage};
use crate::kernel::deployment::{DeployIo, Deployment};
use crate::kernel::transaction::publishing_store::{PublishedIndex, PUBLISHING_LOCK};
use citadel_logging::warn;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::public_path::PublicPath;
use citadel_workspace_types::publishing::{
    PublishContent, PublishDraft, PublishHealth, PublishLimits, PublishPlace,
    PublishRefusal as Refusal, PublishingRequest as Req, PublishingResponse, PublishingState,
};
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::{WorkspaceProtocolResponse, WORKSPACE_ROOT_ID};

const NEEDS_EITHER: &str =
    "Permission denied: seeing this draft needs EditPublishPage or PublishPage";
const NEEDS_EDIT: &str = "Permission denied: changing this draft needs EditPublishPage";
const NEEDS_PUBLISH: &str = "Permission denied: publishing this page needs PublishPage";
const ROOT_ONLY: &str = "Only the workspace's own page can be published so far";
const DRAFT_CHANGED: &str =
    "Someone saved this draft after you opened it. Read their version, then save again";
const INTERNAL: &str = "the server could not answer; try again";

/// A request that did nothing, and why; or the server's own failure.
pub(crate) enum Stop {
    Refused(Refusal, String),
    Failed(NetworkError),
}

impl From<NetworkError> for Stop {
    fn from(error: NetworkError) -> Self {
        Self::Failed(error)
    }
}

pub(crate) fn refused<T>(refusal: Refusal, reason: impl Into<String>) -> Result<T, Stop> {
    Err(Stop::Refused(refusal, reason.into()))
}

/// A node's address on the web, derived from its place in the tree.
fn path_of(node_id: &str) -> Option<PublicPath> {
    (node_id == WORKSPACE_ROOT_ID).then(PublicPath::root)
}

/// Every request is answered with a `Publishing` response that names its node.
pub async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
) -> WorkspaceProtocolResponse {
    let node_id = request.node_id().to_string();
    let answer = match answer(kernel, actor, request).await {
        Ok(state) => PublishingResponse::State(Box::new(state)),
        Err(Stop::Refused(refusal, reason)) => PublishingResponse::Refused {
            node_id,
            refusal,
            reason,
        },
        Err(Stop::Failed(error)) => {
            warn!(target: "citadel", "[Publishing] a request failed: {error}");
            PublishingResponse::Refused {
                node_id,
                refusal: Refusal::Internal,
                reason: INTERNAL.to_string(),
            }
        }
    };
    WorkspaceProtocolResponse::Publishing(answer)
}

async fn answer<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
) -> Result<PublishingState, Stop> {
    let node_id = request.node_id();
    admit(kernel, actor, request).await?;
    let Some(path) = path_of(node_id) else {
        return refused(Refusal::NotThisNode, ROOT_ONLY);
    };
    match request {
        Req::Read { .. } => (),
        Req::SaveDraft {
            content, replaces, ..
        } => save_draft(kernel, actor, node_id, &path, content, replaces.as_deref()).await?,
        Req::Publish { draft_hash, .. } => {
            publish::publish(kernel, actor, node_id, &path, draft_hash).await?
        }
        Req::Restore { release_id, .. } => {
            publish::restore(kernel, actor, node_id, &path, release_id).await?
        }
        Req::TakeDown { .. } => publish::take_down(kernel, actor, node_id, &path).await?,
    }
    state(kernel, node_id, &path).await
}

/// The request's own permission, at its own node.
async fn admit<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
) -> Result<(), Stop> {
    let (any_of, reason): (&[Permission], &str) = match request {
        Req::Read { .. } => (
            &[Permission::EditPublishPage, Permission::PublishPage],
            NEEDS_EITHER,
        ),
        Req::SaveDraft { .. } => (&[Permission::EditPublishPage], NEEDS_EDIT),
        Req::Publish { .. } | Req::Restore { .. } | Req::TakeDown { .. } => {
            (&[Permission::PublishPage], NEEDS_PUBLISH)
        }
    };
    for permission in any_of {
        let holds = kernel
            .domain_operations
            .check_entity_permission(actor, request.node_id(), *permission)
            .await?;
        if holds {
            return Ok(());
        }
    }
    refused(Refusal::Permission, reason)
}

async fn save_draft<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    node_id: &str,
    path: &PublicPath,
    content: &PublishContent,
    replaces: Option<&str>,
) -> Result<(), Stop> {
    let content = StaticPage::check(content.clone(), path)
        .map_err(|why| Stop::Refused(Refusal::Invalid, why.0))?
        .into_inner();
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = PUBLISHING_LOCK.lock().await;
    let stored = backend.publish_draft(node_id).await?;
    if stored.as_ref().map(|draft| draft.hash.as_str()) != replaces {
        return refused(Refusal::Changed, DRAFT_CHANGED);
    }
    let draft = PublishDraft {
        hash: content_hash(&content),
        content,
        by: actor.to_string(),
        at: crate::kernel::external_apps::now_s()?,
    };
    Ok(backend.save_publish_draft(node_id, &draft).await?)
}

async fn state<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    node_id: &str,
    path: &PublicPath,
) -> Result<PublishingState, Stop> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let index = backend.published_index(node_id).await?;
    let (place, health) = match kernel.deploy_io() {
        None => (PublishPlace::NotSetUp, PublishHealth::Down),
        Some(io) => place_and_health(io.as_ref(), path, &index).await,
    };
    Ok(PublishingState {
        node_id: node_id.to_string(),
        draft: backend.publish_draft(node_id).await?,
        live: index.live,
        health,
        releases: index.releases,
        history: index.history,
        place,
        limits: PublishLimits::current(),
    })
}

async fn place_and_health(
    io: &dyn DeployIo,
    path: &PublicPath,
    index: &PublishedIndex,
) -> (PublishPlace, PublishHealth) {
    let place = match io.addresses(path) {
        Ok(Some(addresses)) => PublishPlace::At(addresses),
        Ok(None) => return (PublishPlace::NotSetUp, PublishHealth::Down),
        Err(why) => {
            warn!(target: "citadel", "[Publishing] no address could be read: {}", why.0);
            return (PublishPlace::NotSetUp, PublishHealth::Unknown);
        }
    };
    let health = match io.placed(path).await {
        Err(why) => {
            warn!(target: "citadel", "[Publishing] the placed release could not be read: {}", why.0);
            PublishHealth::Unknown
        }
        Ok(placed) if placed != index.live => PublishHealth::Differs,
        Ok(None) => PublishHealth::Down,
        Ok(Some(_)) => PublishHealth::Up,
    };
    (place, health)
}
