//! What `PublishPage` does: publish the draft, put a kept release back, take the page down. The
//! caller has checked the permission. Each is one step on the outside (`DeployIo`), made after the
//! release is kept and before the list names it, so a failure outside changes nothing here.

use super::{refused, Stop};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::deployment::static_page::{PageRelease, StaticPage};
use crate::kernel::deployment::{DeployIo, DeployUnavailable, Deployment};
use crate::kernel::transaction::publishing_store::{PublishedIndex, PUBLISHING_LOCK};
use citadel_logging::warn;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::public_path::PublicPath;
use citadel_workspace_types::publishing::{
    PublishAction, PublishEvent, PublishRefusal as Refusal, MAX_KEPT_RELEASES,
};
use std::sync::Arc;

const NO_ADDRESS: &str = "This workspace's server has no address for published pages yet";
const NO_DRAFT: &str = "There is no draft to publish. Save one first";
const NOT_THAT_DRAFT: &str =
    "The draft changed since you read it. Read the new version, then publish";
const NO_RELEASE: &str = "That version is no longer kept";
const UNREACHABLE: &str = "The server that shows pages did not finish this. Try again";

fn unreachable(why: DeployUnavailable) -> Stop {
    warn!(target: "citadel", "[Publishing] the host failed: {}", why.0);
    Stop::Refused(Refusal::Unavailable, UNREACHABLE.to_string())
}

/// The way out, when it leads somewhere.
fn outside<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    path: &PublicPath,
) -> Result<Arc<dyn DeployIo>, Stop> {
    let Some(io) = kernel.deploy_io() else {
        return refused(Refusal::NotSetUp, NO_ADDRESS);
    };
    match io.addresses(path).map_err(unreachable)? {
        Some(_) => Ok(io.clone()),
        None => refused(Refusal::NotSetUp, NO_ADDRESS),
    }
}

pub(super) async fn publish<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    node_id: &str,
    path: &PublicPath,
    draft_hash: &str,
) -> Result<(), Stop> {
    let io = outside(kernel, path)?;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = PUBLISHING_LOCK.lock().await;
    let Some(draft) = backend.publish_draft(node_id).await? else {
        return refused(Refusal::NotFound, NO_DRAFT);
    };
    if draft.hash != draft_hash {
        return refused(Refusal::Changed, NOT_THAT_DRAFT);
    }
    // Checked again: a draft saved under earlier rules is held to today's.
    let checked = StaticPage::check(draft.content, path)
        .map_err(|why| Stop::Refused(Refusal::Invalid, why.0))?;
    let at = crate::kernel::external_apps::now_s()?;
    let release = StaticPage::build(checked, actor, at);
    let event = PublishEvent {
        action: PublishAction::Published,
        release: Some(release.summary()),
        by: actor.to_string(),
        at,
    };
    let mut index = backend.published_index(node_id).await?;
    if index.releases.iter().any(|kept| kept.id == release.id) {
        // The same draft, person and second: a repeated request, already kept.
        return put_up(kernel, node_id, path, io.as_ref(), index, &release, event).await;
    }
    backend.save_page_release(node_id, &release).await?;
    index.releases.insert(0, release.summary());
    let dropped = drop_oldest(&mut index, &release.id);
    let put = put_up(kernel, node_id, path, io.as_ref(), index, &release, event).await;
    let unlisted = match &put {
        Ok(()) => dropped,
        Err(_) => vec![release.id],
    };
    for id in unlisted {
        backend.delete_page_release(node_id, &id).await?;
    }
    put
}

pub(super) async fn restore<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    node_id: &str,
    path: &PublicPath,
    release_id: &str,
) -> Result<(), Stop> {
    let io = outside(kernel, path)?;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = PUBLISHING_LOCK.lock().await;
    let index = backend.published_index(node_id).await?;
    let listed = index.releases.iter().any(|kept| kept.id == release_id);
    let kept = backend.page_release(node_id, release_id).await?;
    match kept.filter(|_| listed) {
        None => refused(Refusal::NotFound, NO_RELEASE),
        Some(release) => {
            let event = PublishEvent {
                action: PublishAction::PutBack,
                release: Some(release.summary()),
                by: actor.to_string(),
                at: crate::kernel::external_apps::now_s()?,
            };
            put_up(kernel, node_id, path, io.as_ref(), index, &release, event).await
        }
    }
}

pub(super) async fn take_down<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    node_id: &str,
    path: &PublicPath,
) -> Result<(), Stop> {
    let io = outside(kernel, path)?;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = PUBLISHING_LOCK.lock().await;
    let at = crate::kernel::external_apps::now_s()?;
    StaticPage::teardown(path, io.as_ref())
        .await
        .map_err(unreachable)?;
    let mut index = backend.published_index(node_id).await?;
    let live = index.live.take();
    let release = index.releases.iter().find(|r| Some(&r.id) == live.as_ref());
    index.note(PublishEvent {
        action: PublishAction::TakenDown,
        release: release.cloned(),
        by: actor.to_string(),
        at,
    });
    Ok(backend.save_published_index(node_id, &index).await?)
}

/// Puts `release` at the node's address, then records it as the one people see and `event` as why.
async fn put_up<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    node_id: &str,
    path: &PublicPath,
    io: &dyn DeployIo,
    mut index: PublishedIndex,
    release: &PageRelease,
    event: PublishEvent,
) -> Result<(), Stop> {
    StaticPage::setup(release, path, io)
        .await
        .map_err(unreachable)?;
    index.live = Some(release.id.clone());
    if index.history.first() != Some(&event) {
        index.note(event);
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    Ok(backend.save_published_index(node_id, &index).await?)
}

/// Keeps the newest `MAX_KEPT_RELEASES`, and says which went. `new` goes live, so nothing older
/// needs keeping for being live.
fn drop_oldest(index: &mut PublishedIndex, new: &str) -> Vec<String> {
    debug_assert_eq!(index.releases[0].id, new);
    let keep = index.releases.len().min(MAX_KEPT_RELEASES);
    index
        .releases
        .split_off(keep)
        .into_iter()
        .map(|dropped| dropped.id)
        .collect()
}
