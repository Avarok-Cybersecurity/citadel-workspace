//! `Preview`: what a link posted in the workspace points at, for its card, asked with the
//! viewer's own session.
//!
//! Answered only for a member who may view the target; everyone else gets the same
//! `LinkUnavailable` a refused resolve does, so a card never tells someone without access that a
//! thing exists, or what it is called. A secure link is admitted by its grants as `Resolve` would
//! admit it, and a node it opens still needs `ViewContent` on that node: a link never grants
//! permission. Nothing is written: a one-time link is not used up, its uses are not counted, and
//! no booking guest is admitted by being shown a card.

use super::secure_links::{answer, unavailable, Answer};
use super::secure_links_resolve::{node_views, standing_of};
use crate::handlers::domain::async_ops::AsyncPermissionOperations;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::secure_links::rules::{decide_resolve, ResolveDecision};
use crate::kernel::secure_links::target::{target_node_id, validate_target};
use crate::kernel::secure_links::token::digest_of;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::secure_links::{LinkPointer, NodePreview, SecureLinksResponse};
use citadel_workspace_types::structs::{DomainNode, Permission};
use std::collections::HashMap;

pub(super) async fn preview<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    link: &LinkPointer,
    now: u64,
) -> Answer {
    let Some(target) = target_of(kernel, actor, link, now).await? else {
        return unavailable();
    };
    let node = match target_node_id(&target) {
        Ok(Some(node_id)) => match node_preview(kernel, actor, &node_id).await? {
            Some(node) => Some(node),
            None => return unavailable(),
        },
        Ok(None) => None,
        Err(_) => return unavailable(),
    };
    answer(SecureLinksResponse::Previewed { target, node })
}

/// The in-app path `link` opens, for a member in good standing it admits; None for anyone else.
async fn target_of<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    link: &LinkPointer,
    now: u64,
) -> Result<Option<String>, NetworkError> {
    let mut visitor = standing_of(kernel, actor).await?;
    if !visitor.member {
        return Ok(None);
    }
    match link {
        LinkPointer::Target { target } => {
            Ok(validate_target(target).is_ok().then(|| target.clone()))
        }
        LinkPointer::Token { token } => {
            let digest = digest_of(token);
            let record = kernel
                .domain_operations
                .backend_tx_manager
                .link_by_digest(&digest)
                .await?;
            if let Some(record) = &record {
                visitor.node_views = node_views(kernel, actor, record).await?;
            }
            Ok(
                match decide_resolve(record.as_ref(), &digest, &visitor, now) {
                    ResolveDecision::Admit { guest: None, .. } => record.map(|r| r.target),
                    ResolveDecision::Admit { guest: Some(_), .. }
                    | ResolveDecision::Unavailable => None,
                },
            )
        }
    }
}

/// The node as `actor` may see it; None when it is gone or they may not view it.
async fn node_preview<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    node_id: &str,
) -> Result<Option<NodePreview>, NetworkError> {
    let ops = &kernel.domain_operations;
    if !ops
        .check_entity_permission(actor, node_id, Permission::ViewContent)
        .await?
    {
        return Ok(None);
    }
    let nodes = ops.backend_tx_manager.get_all_nodes_shared().await?;
    let Some(node) = nodes.get(node_id) else {
        return Ok(None);
    };
    let schema = ops.backend_tx_manager.get_tree_schema_or_default().await?;
    Ok(Some(NodePreview {
        name: node.name.clone(),
        level: schema.label_for(node.entity_type.type_name()).to_string(),
        path: ancestors(&nodes, node),
    }))
}

/// The names above `node`, outermost first; a broken or cyclic parent chain stops the walk.
fn ancestors(nodes: &HashMap<String, DomainNode>, node: &DomainNode) -> Vec<String> {
    let mut names = Vec::new();
    let mut parent = node.parent_id.as_deref();
    while let Some(id) = parent {
        let Some(above) = nodes.get(id) else { break };
        if names.len() >= nodes.len() {
            break;
        }
        names.push(above.name.clone());
        parent = above.parent_id.as_deref();
    }
    names.reverse();
    names
}
