//! Connections of accounts to the workspace server's own lane handling, each `Hello` the server
//! sends them kept: what is tested is what a computer and a member are told, and when.
#![allow(dead_code)]

use citadel_sdk::citadel_negotiation::{Hello, SettingId, VpnRoles};
use citadel_sdk::prelude::NetworkError;
use citadel_sdk::vpn::citadel_vpn::{
    AccountSays, Audience, RecordsOffer, ServerOffer, ServerSays, Serves, VpnHelloBody, Word,
};
use citadel_types::proto::volunteer::{Bound, ResourceLimit};
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::workspace_vpn::confirm::{LinkId, Whose};
use citadel_workspace_server_kernel::kernel::workspace_vpn::issuer::{
    ended, heard, joined, HelloLane,
};
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use citadel_workspace_types::structs::NodeEntityType;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::GateKernel;
use common::roles_fixture::{MEMBER_ROLE_ID, OWNER_ROLE_ID};
use common::workspace_turn_test_utils::{enrol, turn_kernel};
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::Duration;

pub const ADMIN: &str = "olive";
/// The computer whose line others use, and its account.
pub const NODE: (u64, &str) = (7_700_000_000_007, "xavier");
pub const MIA: (u64, &str) = (1_100_000_000_011, "mia");
pub const YES: Word = Word::Yes { in_rooms: false };
pub const IN_A_ROOM: Word = Word::Yes { in_rooms: true };

/// Everything the server sent on one connection.
#[derive(Default)]
pub struct Sent(Mutex<Vec<Hello>>);

impl HelloLane for Sent {
    fn resend(&self, hello: Hello) -> Result<(), NetworkError> {
        self.0.lock().push(hello);
        Ok(())
    }
}

pub struct Connection {
    kernel: Arc<GateKernel>,
    sent: Arc<Sent>,
    pub link: LinkId,
    round: Mutex<u64>,
}

pub async fn workspace() -> Arc<GateKernel> {
    let kernel = turn_kernel().await;
    enrol(&kernel, ADMIN, OWNER_ROLE_ID).await;
    enrol(&kernel, NODE.1, MEMBER_ROLE_ID).await;
    enrol(&kernel, MIA.1, MEMBER_ROLE_ID).await;
    kernel
}

pub fn connect(kernel: &Arc<GateKernel>, (cid, user): (u64, &str), device: u8) -> Connection {
    let sent = Arc::new(Sent::default());
    let whose = Whose {
        cid,
        user_id: user.into(),
        device: [device; 16],
    };
    let link = joined(kernel, whose, sent.clone());
    Connection {
        kernel: kernel.clone(),
        sent,
        link,
        round: Mutex::new(0),
    }
}

fn offer() -> ServerOffer {
    ServerOffer {
        label: "home".into(),
        region: None,
        serves: Serves::Internet,
        v4_pool: None,
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().expect("resolver")],
        mtu: 1280,
        records: RecordsOffer {
            on: false,
            days: 30,
        },
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Named,
    }
}

impl Connection {
    /// Says `body` as an agent of `protocol` does.
    pub async fn says_as(&self, protocol: u32, server: bool, body: VpnHelloBody) {
        let roles = VpnRoles {
            relay: false,
            server,
        };
        let hello = Hello::new(protocol, Vec::new())
            .with_vpn_roles(roles)
            .with_body(SettingId::VPN, body.encode());
        heard(&self.kernel, self.link, &hello).await;
    }

    fn account(&self, computers: &[u64], rooms: &[&str]) -> AccountSays {
        let mut round = self.round.lock();
        *round += 1;
        AccountSays {
            round: *round,
            confirm_me_to: computers.iter().copied().collect(),
            offered_in: rooms.iter().map(|room| room.to_string()).collect(),
        }
    }

    /// Asks to be confirmed to exactly `computers`.
    pub async fn asks_for(&self, computers: &[u64]) {
        let body = VpnHelloBody {
            account: Some(self.account(computers, &[])),
            ..VpnHelloBody::default()
        };
        let protocol = *citadel_proto::constants::PROTOCOL_VERSION;
        self.says_as(protocol, false, body).await;
    }

    /// Offers its exit, to `rooms` besides the people it names itself.
    pub async fn offers(&self, rooms: &[&str]) {
        self.offers_and_asks_for(rooms, &[]).await;
    }

    pub async fn offers_and_asks_for(&self, rooms: &[&str], computers: &[u64]) {
        let body = VpnHelloBody {
            offer: Some(offer()),
            account: Some(self.account(computers, rooms)),
            ..VpnHelloBody::default()
        };
        let protocol = *citadel_proto::constants::PROTOCOL_VERSION;
        self.says_as(protocol, true, body).await;
    }

    pub async fn drops(&self) {
        ended(&self.kernel, self.link).await;
    }

    /// How many times it was sent a `Hello`.
    pub fn count(&self) -> usize {
        self.sent.0.lock().len()
    }

    /// The last body it was sent, as its bytes.
    pub fn last_body(&self) -> Option<Vec<u8>> {
        let sent = self.sent.0.lock();
        Some(sent.last()?.body(SettingId::VPN)?.to_vec())
    }

    pub fn last(&self) -> Option<ServerSays> {
        VpnHelloBody::decode(&self.last_body()?).ok()?.server
    }

    /// The last word it was told on account `cid`.
    pub fn word_on(&self, cid: u64) -> Option<Word> {
        self.last()?.confirmed.get(&cid).copied()
    }

    /// Told at once: sooner than the server's list is made again, which would carry the word too.
    /// The tests' clock stands still while anything runs, so a slow machine is no slower here.
    pub async fn until_told(&self, cid: u64, want: Word) {
        let told = async {
            while self.word_on(cid) != Some(want) {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        };
        let told = tokio::time::timeout(Duration::from_millis(500), told).await;
        assert!(told.is_ok(), "{want:?} not told: {:?}", self.last());
    }
}

/// Lets everything the server set going run, a list being made again among it.
pub async fn settled() {
    tokio::time::sleep(Duration::from_secs(3)).await;
}

pub async fn commands(kernel: &GateKernel, request: WorkspaceProtocolRequest) {
    let answer = process_command_with_user(kernel, &request, ADMIN)
        .await
        .expect("answered");
    assert!(
        !matches!(answer, WorkspaceProtocolResponse::Error(_)),
        "{answer:?}"
    );
}

pub async fn set_role(kernel: &GateKernel, user: &str, role: &str) {
    let request = WorkspaceProtocolRequest::UpdateMemberRole {
        user_id: user.into(),
        role: role.into(),
        metadata: None,
    };
    commands(kernel, request).await;
}

pub async fn bans(kernel: &GateKernel, user: &str) {
    let user_id = user.to_string();
    commands(kernel, WorkspaceProtocolRequest::Ban { user_id }).await;
}

/// A new node named `name` below `parent`; its id.
pub async fn node(kernel: &GateKernel, kind: &str, name: &str, parent: &str) -> String {
    let request = WorkspaceProtocolRequest::CreateNode {
        parent_id: Some(parent.into()),
        entity_type: NodeEntityType::Child(kind.into()),
        name: name.into(),
        description: String::new(),
        metadata: None,
    };
    match process_command_with_user(kernel, &request, ADMIN).await {
        Ok(WorkspaceProtocolResponse::Node(node)) => node.id,
        other => panic!("{other:?}"),
    }
}

pub async fn office(kernel: &GateKernel, name: &str) -> String {
    node(kernel, "Office", name, WORKSPACE_ROOT_ID).await
}

pub async fn joins(kernel: &GateKernel, user: &str, node: &str) {
    joins_as(kernel, user, node, MEMBER_ROLE_ID).await;
}

pub async fn joins_as(kernel: &GateKernel, user: &str, node: &str, role: &str) {
    let request = WorkspaceProtocolRequest::AddMember {
        user_id: user.into(),
        domain_id: Some(node.into()),
        role: role.into(),
        metadata: None,
    };
    commands(kernel, request).await;
}

pub async fn leaves(kernel: &GateKernel, user: &str, node: &str) {
    let request = WorkspaceProtocolRequest::RemoveMember {
        user_id: user.into(),
        domain_id: Some(node.into()),
    };
    commands(kernel, request).await;
}
