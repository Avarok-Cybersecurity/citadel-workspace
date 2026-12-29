//! A computer whose exit is offered in rooms is told who is in them (docs/plans/vpn/07-exit.md
//! §7.10): exactly the people their member lists show its account, kept as they change, and
//! nothing of what any of them may do. Through the lane handling and the commands a running
//! server uses.
//!
//! Controls: `words::entitled` keeps only holders of *Use VPN* -> the guest is missing; leave out
//! `is_listed` -> the banned account stays named; leave the offered links out of
//! `Confirmations::computers` -> a member who joins is never told of.
#![cfg(feature = "vpn")]

mod vpn_confirms;

use citadel_types::user::username_to_cid;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use citadel_workspace_types::{WorkspaceProtocolRequest as Request, WorkspaceProtocolResponse};
use common::member_test_utils::GateKernel;
use common::roles_fixture::GUEST_ROLE_ID;
use common::workspace_turn_test_utils::enrol;
use std::collections::BTreeSet;
use std::time::Duration;
use vpn_confirms::*;

const GUS: &str = "gus";

/// `node` is told at once that `people`, by name, are in the rooms it is offered in: sooner than
/// the server's list is made again, which would carry it too.
async fn is_told_of(node: &Connection, people: &[&str]) {
    let want: BTreeSet<u64> = people.iter().map(|name| username_to_cid(name)).collect();
    let named = || node.last().map(|says| says.entitled);
    let told = async {
        while named().as_ref() != Some(&want) {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    let told = tokio::time::timeout(Duration::from_millis(500), told).await;
    assert!(told.is_ok(), "{people:?} not told: {:?}", node.last());
}

/// Whom ListMembers shows `NODE`'s account as named in `room` or above it, but for itself.
async fn listed(kernel: &GateKernel, room: &str) -> Vec<String> {
    let list = Request::ListMembers {
        domain_id: Some(room.into()),
    };
    let answer = process_command_with_user(kernel, &list, NODE.1).await;
    let Ok(WorkspaceProtocolResponse::Members {
        members,
        inherited_from,
        ..
    }) = answer
    else {
        panic!("{answer:?}");
    };
    let named = |id: &String| {
        inherited_from
            .get(id)
            .is_none_or(|via| via != WORKSPACE_ROOT_ID)
    };
    let ids = members.into_iter().map(|member| member.id);
    let mut ids: Vec<String> = ids.filter(|id| named(id) && id != NODE.1).collect();
    ids.sort();
    ids
}

#[tokio::test(start_paused = true)]
async fn the_people_a_rooms_list_shows_are_told_of_as_they_come_and_go() {
    let kernel = workspace().await;
    enrol(&kernel, GUS, GUEST_ROLE_ID).await;
    let office = office(&kernel, "Finance").await;
    let room = vpn_confirms::node(&kernel, "Room", "Payroll", &office).await;
    // Whoever made them is named in them.
    let made = listed(&kernel, &room).await;
    let with = |more: &[&str]| -> Vec<String> {
        let mut all = made.clone();
        all.extend(more.iter().map(|name| name.to_string()));
        all.sort();
        all
    };
    let node = connect(&kernel, NODE, 1);
    node.offers(&[&room]).await;
    let is_told = async |people: Vec<String>| {
        let names: Vec<&str> = people.iter().map(String::as_str).collect();
        is_told_of(&node, &names).await;
        assert_eq!(listed(&kernel, &room).await, people, "what the list shows");
        settled().await;
    };
    is_told(with(&[])).await;
    joins(&kernel, MIA.1, &room).await;
    is_told(with(&[MIA.1])).await;
    // Without Use VPN: nobody who did not ask is told apart by what they may do.
    joins_as(&kernel, GUS, &office, GUEST_ROLE_ID).await;
    is_told(with(&[GUS, MIA.1])).await;
    assert!(node.last().expect("told").confirmed.is_empty());
    let ban = Request::Ban {
        user_id: GUS.into(),
    };
    commands(&kernel, ban).await;
    is_told(with(&[MIA.1])).await;
    leaves(&kernel, MIA.1, &room).await;
    is_told(with(&[])).await;
}

#[tokio::test(start_paused = true)]
async fn a_hidden_list_or_a_room_not_offered_in_names_nobody() {
    let kernel = workspace().await;
    let room = office(&kernel, "Finance").await;
    joins(&kernel, MIA.1, &room).await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    is_told_of(&node, &[]).await;
    node.offers(&[&room, "no-such-room"]).await;
    let shown = listed(&kernel, &room).await;
    assert!(shown.iter().any(|name| name == MIA.1), "{shown:?}");
    let names: Vec<&str> = shown.iter().map(String::as_str).collect();
    is_told_of(&node, &names).await;
    let hide = Request::SetMembersVisible {
        node_id: room.clone(),
        visible: false,
    };
    commands(&kernel, hide).await;
    is_told_of(&node, &[]).await;
}
