//! The workspace server confirms a member to the computer whose VPN it wants to use
//! (docs/plans/vpn/07-exit.md §7.10): only once the member asked, again at each change, and in a
//! way that tells neither side more than that. Through the lane handling and the commands a
//! running server uses; the wire around it is vpn_workspace_exit_end_to_end.rs.
//!
//! Controls: drop `tell_all_soon` from `command_processor::process_entry` → the removed
//! permission and the left room are never told; let `Confirmations::to_tell` hand out every
//! account that asked for any computer → the one who did not ask is named.
#![cfg(feature = "vpn")]

mod vpn_confirms;

use citadel_sdk::vpn::citadel_vpn::{AccountSays, VpnHelloBody, Word};
use citadel_workspace_types::workspace_vpn::{VpnAdvertisePolicy, WorkspaceVpnRequest};
use citadel_workspace_types::WorkspaceProtocolRequest;
use common::roles_fixture::{GUEST_ROLE_ID, MEMBER_ROLE_ID};
use common::workspace_turn_test_utils::enrol;
use vpn_confirms::*;

#[tokio::test(start_paused = true)]
async fn server_tells_only_after_the_member_asked() {
    let kernel = workspace().await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[]).await;
    settled().await;
    assert_eq!(node.word_on(MIA.0), None);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, YES).await;
}

/// A computer that names accounts itself hears nothing of them, here or not: what it says asks
/// for them to be told of it.
#[tokio::test(start_paused = true)]
async fn question_about_one_who_did_not_ask_is_silence() {
    let kernel = workspace().await;
    let _mia = connect(&kernel, MIA, 2);
    let node = connect(&kernel, NODE, 1);
    node.offers_and_asks_for(&[], &[MIA.0, 4242]).await;
    settled().await;
    let says = node.last().expect("answered");
    assert!(says.confirmed.is_empty(), "{says:?}");
}

/// Whether the computer asked for is offered, connected or even there: the same bytes, in the
/// member's hands before the computer hears anything.
#[tokio::test(start_paused = true)]
async fn same_reply_for_unknown_offline_and_not_offering() {
    const SILENT: (u64, &str) = (3_300_000_000_033, "sven");
    let kernel = workspace().await;
    enrol(&kernel, SILENT.1, MEMBER_ROLE_ID).await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    let silent = connect(&kernel, SILENT, 3);
    silent.asks_for(&[]).await;
    settled().await;
    let (offline, unknown) = (2_200_000_000_022, 4242);
    let mut replies = Vec::new();
    for computer in [NODE.0, SILENT.0, offline, unknown] {
        let mia = connect(&kernel, MIA, 2);
        mia.asks_for(&[computer]).await;
        assert_eq!(mia.count(), 1, "answered at once, and once");
        assert_eq!(node.word_on(MIA.0), None, "before the computer is told");
        replies.push(mia.last_body().expect("a body"));
        mia.asks_for(&[]).await;
        mia.drops().await;
    }
    assert!(replies.windows(2).all(|two| two[0] == two[1]));
}

#[tokio::test(start_paused = true)]
async fn permission_removed_ends_at_once() {
    let kernel = workspace().await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, YES).await;
    settled().await;
    set_role(&kernel, MIA.1, GUEST_ROLE_ID).await;
    node.until_told(MIA.0, Word::No).await;
    settled().await;
    set_role(&kernel, MIA.1, MEMBER_ROLE_ID).await;
    node.until_told(MIA.0, YES).await;
    bans(&kernel, MIA.1).await;
    node.until_told(MIA.0, Word::No).await;
}

/// Its owner's ban ends it as a server too: nobody is confirmed to it, in a room or not.
#[tokio::test(start_paused = true)]
async fn a_banned_accounts_computer_is_confirmed_nobody() {
    let kernel = workspace().await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, YES).await;
    settled().await;
    bans(&kernel, NODE.1).await;
    node.until_told(MIA.0, Word::No).await;
}

/// The member's own session is down: the computer it uses is told of a change all the same.
#[tokio::test(start_paused = true)]
async fn permission_removed_while_the_member_is_away_ends_at_once() {
    let kernel = workspace().await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, YES).await;
    mia.drops().await;
    settled().await;
    assert_eq!(node.word_on(MIA.0), Some(YES), "kept for its return");
    set_role(&kernel, MIA.1, GUEST_ROLE_ID).await;
    node.until_told(MIA.0, Word::No).await;
}

/// In a room by its own list or an office's above it, and in none by being in the workspace.
#[tokio::test(start_paused = true)]
async fn room_left_ends_at_once() {
    let kernel = workspace().await;
    let office = office(&kernel, "Finance").await;
    let room = vpn_confirms::node(&kernel, "Room", "Payroll", &office).await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[&room]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, YES).await;
    for place in [&room, &office] {
        settled().await;
        joins(&kernel, MIA.1, place).await;
        node.until_told(MIA.0, IN_A_ROOM).await;
        settled().await;
        leaves(&kernel, MIA.1, place).await;
        node.until_told(MIA.0, YES).await;
    }
    joins(&kernel, MIA.1, &room).await;
    node.until_told(MIA.0, IN_A_ROOM).await;
    node.offers(&[]).await;
    assert_eq!(node.word_on(MIA.0), Some(YES), "the room is not offered to");
}

/// The roster of a room its members are hidden in stays hidden from a computer that offers to it.
#[tokio::test(start_paused = true)]
async fn a_room_whose_members_are_hidden_counts_nobody() {
    let kernel = workspace().await;
    let room = office(&kernel, "Finance").await;
    joins(&kernel, MIA.1, &room).await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[&room]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, IN_A_ROOM).await;
    settled().await;
    let hide = WorkspaceProtocolRequest::SetMembersVisible {
        node_id: room.clone(),
        visible: false,
    };
    commands(&kernel, hide).await;
    node.until_told(MIA.0, YES).await;
}

#[tokio::test(start_paused = true)]
async fn sign_out_ends_at_once() {
    let kernel = workspace().await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, YES).await;
    // The agent's goodbye asks for nothing (kernel/negotiation_vpn.rs), and is answered.
    let answered = mia.count();
    mia.asks_for(&[]).await;
    assert_eq!(mia.count(), answered + 1);
    mia.drops().await;
    node.until_told(MIA.0, Word::Withdrawn).await;
}

/// Offered to one room or to another, the computer reads the same bytes.
#[tokio::test(start_paused = true)]
async fn node_never_hears_which_rooms() {
    let kernel = workspace().await;
    let rooms = [
        office(&kernel, "Finance").await,
        office(&kernel, "Legal").await,
    ];
    joins(&kernel, MIA.1, &rooms[1]).await;
    let mut heard = Vec::new();
    for offered in [vec![&rooms[1]], vec![&rooms[0], &rooms[1]]] {
        let node = connect(&kernel, NODE, 1);
        let offered: Vec<&str> = offered.iter().map(|room| room.as_str()).collect();
        node.offers(&offered).await;
        let mia = connect(&kernel, MIA, 2);
        mia.asks_for(&[NODE.0]).await;
        node.until_told(MIA.0, IN_A_ROOM).await;
        heard.push(node.last_body().expect("a body"));
        mia.drops().await;
        node.drops().await;
    }
    assert_eq!(heard[0], heard[1]);
}

/// On the admin's list or not, a computer is told the same way.
#[tokio::test(start_paused = true)]
async fn listed_and_unlisted_node_take_the_same_path() {
    let kernel = workspace().await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    let mia = connect(&kernel, MIA, 2);
    mia.asks_for(&[NODE.0]).await;
    node.until_told(MIA.0, YES).await;
    let unlisted = node.last();
    for advertised in [vec![NODE.0], vec![]] {
        let policy = VpnAdvertisePolicy {
            advertised,
            allow_citadel_relays: false,
        };
        let request = WorkspaceVpnRequest::SetPolicy { policy };
        commands(&kernel, WorkspaceProtocolRequest::WorkspaceVpn(request)).await;
        settled().await;
        assert_eq!(node.last(), unlisted);
    }
}

/// An agent from before it can ask is not heard as asking, and is answered nothing.
#[tokio::test(start_paused = true)]
async fn an_older_agent_asks_nothing_and_hears_nothing() {
    let kernel = workspace().await;
    let node = connect(&kernel, NODE, 1);
    node.offers(&[]).await;
    let mia = connect(&kernel, MIA, 2);
    let account = AccountSays {
        round: 1,
        confirm_me_to: [NODE.0].into(),
        offered_in: vec![],
    };
    let body = VpnHelloBody {
        account: Some(account),
        ..VpnHelloBody::default()
    };
    let older = *citadel_proto::constants::PROTOCOL_VERSION - 1;
    mia.says_as(older, false, body).await;
    settled().await;
    assert_eq!(mia.last(), None);
    assert_eq!(node.word_on(MIA.0), None);
}
