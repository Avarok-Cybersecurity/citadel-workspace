//! `subtree`: what a `NodeTree` install reaches. At the workspace root that is every top-level
//! space, whichever way it names its parent, and everything below them.

use super::apps_gather::subtree;
use crate::WORKSPACE_ROOT_ID;
use citadel_workspace_types::structs::{DomainNode, DomainPermissions, NodeEntityType};
use std::collections::{BTreeSet, HashMap};

fn node(id: &str, parent: Option<&str>) -> DomainNode {
    DomainNode {
        id: id.to_string(),
        parent_id: parent.map(str::to_string),
        entity_type: NodeEntityType::Child("Level".to_string()),
        depth: 1,
        name: id.to_string(),
        description: String::new(),
        owner_id: "owner".to_string(),
        members: vec![],
        children: vec![],
        mdx_content: String::new(),
        mdx_content_hash: citadel_workspace_types::structs::mdx_content_hash(""),
        rules: None,
        chat_enabled: false,
        chat_channel_id: None,
        default_permissions: DomainPermissions::default(),
        metadata: vec![],
        allowed_child_types: None,
        is_default: false,
        created_at: 0,
        updated_at: 0,
    }
}

/// eng names no parent; ops names the root; eng-1 is below eng.
fn tree() -> HashMap<String, DomainNode> {
    [
        node("eng", None),
        node("eng-1", Some("eng")),
        node("ops", Some(WORKSPACE_ROOT_ID)),
    ]
    .into_iter()
    .map(|n| (n.id.clone(), n))
    .collect()
}

fn reached(root: &str) -> BTreeSet<String> {
    subtree(&tree(), root).into_iter().collect()
}

#[test]
fn the_workspace_root_reaches_every_space_whichever_parent_it_names() {
    let all: BTreeSet<String> = [WORKSPACE_ROOT_ID, "eng", "eng-1", "ops"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    assert_eq!(reached(WORKSPACE_ROOT_ID), all);
}

#[test]
fn control_a_space_reaches_only_itself_and_what_is_below_it() {
    let eng: BTreeSet<String> = ["eng", "eng-1"].iter().map(|s| s.to_string()).collect();
    assert_eq!(reached("eng"), eng);
    assert_eq!(reached("ops"), ["ops".to_string()].into_iter().collect());
}
