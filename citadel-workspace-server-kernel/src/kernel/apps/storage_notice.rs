//! Who is told that an app wrote to a node's storage (`AppEvent::StorageChanged`'s producer,
//! Calendar design §3.3.1), pure.
//!
//! A write to `storage.node` or `storage.node.authored` is announced to the sessions that may view
//! the node, naming the install, the store and the keys and never a value; their pages pass it to
//! that install's running instances, which read the keys again with their own rights. One session
//! serves every tab and instance in a browser, so the writer's session is told too.
//!
//! Only an install whose reach is the node's viewers is announced on a node: a workspace-, node-
//! or tree-scoped one. A users- or self-scoped install reaches a list of members, which the node's
//! viewers are not, so announcing its writes would tell them about an install they do not run.
//!
//! A chat's install (`PeerChat`, `GroupChat`) keeps the chat's own data in its scope store, which
//! every member of the chat reads and writes: a write there is announced to each of them, by name,
//! so a member whose page is not showing the chat still learns of it. User stores are not announced.

/// Who is told of a write: a node's viewers, or the named members of a chat.
use super::storage::Namespace;
use citadel_app_sdk_types::calls::StorageBackend;
use citadel_workspace_types::apps::InstallScope;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NoticeAudience {
    Node(String),
    Members(Vec<String>),
}

/// What to announce, and to whom, after a write to `namespace` by an install at `scope`.
pub fn storage_notice(
    scope: &InstallScope,
    namespace: &Namespace,
) -> Option<(NoticeAudience, StorageBackend)> {
    if matches!(namespace, Namespace::Scope)
        && matches!(
            scope,
            InstallScope::PeerChat { .. } | InstallScope::GroupChat { .. }
        )
    {
        return Some((
            NoticeAudience::Members(scope.named_members().to_vec()),
            StorageBackend::Scope,
        ));
    }
    let reaches_viewers = matches!(
        scope,
        InstallScope::Workspace | InstallScope::Node(_) | InstallScope::NodeTree(_)
    );
    if !reaches_viewers {
        return None;
    }
    match namespace {
        Namespace::Node(node) => Some((
            NoticeAudience::Node(node.clone()),
            StorageBackend::Node {
                node_id: node.clone(),
            },
        )),
        Namespace::NodeAuthored { node, author } => Some((
            NoticeAudience::Node(node.clone()),
            StorageBackend::NodeAuthored {
                node_id: node.clone(),
                author: author.clone(),
            },
        )),
        Namespace::User(_) | Namespace::Scope => None,
    }
}
