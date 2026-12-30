//! A name registered anew starts with a new member's role, whatever the account that held it
//! before was given.
//!
//! Against the production server: the account store that knows one registration from the next,
//! and the event that says an account is gone, are the SDK's.

use citadel_sdk::prelude::*;
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use citadel_workspace_types::structs::{NodeEntityType, User};
use citadel_workspace_types::{
    GroupMessage, GroupMessageType, WorkspaceProtocolPayload, WorkspaceProtocolRequest,
    WorkspaceProtocolResponse,
};
use common::production_client::{ask, registration, run_client};
use common::production_server::start_production_server_with;
use common::roles_fixture::{ADMIN_ROLE_ID, MEMBER_ROLE_ID};
use std::time::Duration;

const OWNER: &str = common::test_user!("owner1230");
const MEMBER: &str = common::test_user!("dana1230");

/// One session's channel.
struct Session<R: Ratchet> {
    tx: PeerChannelSendHalf<R>,
    rx: PeerChannelRecvHalf<R>,
}

impl<R: Ratchet> Session<R> {
    /// `username`'s record, once there is one.
    async fn member(&mut self, username: &str) -> Result<User, NetworkError> {
        let user_id = username.to_string();
        let request = WorkspaceProtocolRequest::GetMember { user_id };
        ask(&mut self.tx, &mut self.rx, request, |answer| match answer {
            WorkspaceProtocolResponse::Member(user) => Some(user),
            _ => None,
        })
        .await
    }

    async fn role_of(&mut self, username: &str) -> Result<Option<String>, NetworkError> {
        let user = self.member(username).await?;
        Ok(user.role_id_in(WORKSPACE_ROOT_ID).map(str::to_string))
    }

    async fn make_admin(&mut self, username: &str) -> Result<(), NetworkError> {
        let request = WorkspaceProtocolRequest::UpdateMemberRole {
            user_id: username.to_string(),
            role: ADMIN_ROLE_ID.to_string(),
            metadata: None,
        };
        ask(&mut self.tx, &mut self.rx, request, |answer| {
            matches!(answer, WorkspaceProtocolResponse::MemberRoleUpdated { .. }).then_some(())
        })
        .await
    }

    /// A room with a chat, and the chat's id.
    async fn open_a_room(&mut self) -> Result<String, NetworkError> {
        let request = WorkspaceProtocolRequest::CreateNode {
            parent_id: Some(WORKSPACE_ROOT_ID.to_string()),
            entity_type: NodeEntityType::Child("Office".to_string()),
            name: "Lobby".to_string(),
            description: String::new(),
            metadata: None,
        };
        ask(&mut self.tx, &mut self.rx, request, |answer| match answer {
            WorkspaceProtocolResponse::Node(node) => node.chat_channel_id,
            _ => None,
        })
        .await
    }

    async fn say(&mut self, chat: &str, content: &str) -> Result<GroupMessage, NetworkError> {
        let request = WorkspaceProtocolRequest::SendGroupMessage {
            group_id: chat.to_string(),
            message_type: GroupMessageType::Text,
            content: content.to_string(),
            reply_to: None,
            mentions: None,
        };
        ask(&mut self.tx, &mut self.rx, request, |answer| match answer {
            WorkspaceProtocolResponse::GroupMessageNotification { message, .. } => Some(message),
            _ => None,
        })
        .await
    }

    async fn said(&mut self, chat: &str) -> Result<Vec<GroupMessage>, NetworkError> {
        let request = WorkspaceProtocolRequest::GetGroupMessages {
            group_id: chat.to_string(),
            before_timestamp: None,
            limit: None,
        };
        ask(&mut self.tx, &mut self.rx, request, |answer| match answer {
            WorkspaceProtocolResponse::GroupMessages { messages, .. } => Some(messages),
            _ => None,
        })
        .await
    }

    /// Ask for `message` to read `content`, whatever the answer.
    async fn reword(&mut self, message: &GroupMessage, content: &str) -> Result<(), NetworkError> {
        let request = WorkspaceProtocolRequest::EditGroupMessage {
            group_id: message.group_id.clone(),
            message_id: message.id.clone(),
            new_content: content.to_string(),
        };
        let payload = WorkspaceProtocolPayload::Request(request);
        let bytes = serde_json::to_vec(&payload).expect("encode");
        self.tx.send(bytes).await
    }

    async fn lists(&mut self, username: &str) -> Result<bool, NetworkError> {
        let request = GET_WORKSPACE;
        let members = ask(&mut self.tx, &mut self.rx, request, |answer| match answer {
            WorkspaceProtocolResponse::Workspace(workspace) => Some(workspace.members),
            _ => None,
        })
        .await?;
        Ok(members.iter().any(|member| member == username))
    }
}

const GET_WORKSPACE: WorkspaceProtocolRequest =
    WorkspaceProtocolRequest::GetWorkspace { workspace_id: None };

#[tokio::test(flavor = "multi_thread")]
async fn a_new_registration_starts_with_a_new_members_role() {
    citadel_logging::setup_log();
    let addr = start_production_server_with("allow_first_connect_admin = true\n").await;
    run_client(registration(addr, OWNER), move |mut conn| async move {
        let (tx, rx) = conn.take_channel().expect("channel").split();
        let mut owner = Session { tx, rx };
        owner.member(OWNER).await?;
        let chat = owner.open_a_room().await?;
        let earlier = chat.clone();

        let (mut owner, hello) =
            run_client(registration(addr, MEMBER), move |mut conn| async move {
                let (tx, rx) = conn.take_channel().expect("channel").split();
                let hello = Session { tx, rx }.say(&earlier, "hello").await?;
                assert_eq!(
                    owner.role_of(MEMBER).await?.as_deref(),
                    Some(MEMBER_ROLE_ID)
                );
                owner.make_admin(MEMBER).await?;
                assert_eq!(owner.role_of(MEMBER).await?.as_deref(), Some(ADMIN_ROLE_ID));
                conn.deregister().await?;
                Ok((owner, hello))
            })
            .await;
        // The client is told first, the kernel next.
        let mut left = 50;
        while owner.lists(MEMBER).await? {
            left -= 1;
            assert!(left > 0, "the membership outlived the account");
            tokio::time::sleep(Duration::from_millis(100)).await;
        }

        run_client(registration(addr, MEMBER), move |mut conn| async move {
            let member = owner.member(MEMBER).await?;
            assert_eq!(member.role_id_in(WORKSPACE_ROOT_ID), Some(MEMBER_ROLE_ID));
            assert!(member.permissions.is_empty(), "{:?}", member.permissions);

            // What the earlier account said stays, and is not this one's to change.
            let (tx, rx) = conn.take_channel().expect("channel").split();
            let mut anew = Session { tx, rx };
            anew.reword(&hello, "changed").await?;
            let hi = anew.say(&chat, "hi").await?;
            anew.reword(&hi, "hi again").await?;
            let said = anew.said(&chat).await?;
            let reads = |message: &GroupMessage| {
                let found = said.iter().find(|stored| stored.id == message.id);
                found.expect("stored").content.clone()
            };
            assert_eq!([reads(&hello), reads(&hi)], ["hello", "hi again"]);
            Ok(())
        })
        .await;
        Ok(())
    })
    .await;
}
