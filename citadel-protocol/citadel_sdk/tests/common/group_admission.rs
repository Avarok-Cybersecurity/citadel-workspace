//! Scaffolding for tests of who enters a group: nodes that know the group's key and each other's
//! place in the test, and need not be contacts.

use super::group::*;
use citadel_io::tokio;
use citadel_io::tokio::sync::Barrier;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// How long to watch for a group channel that must not open. One that opens does so within a few
/// relays of the server's answer.
const NO_CHANNEL: Duration = Duration::from_secs(5);

/// What the nodes of one test share: the group, and where they meet.
pub struct Meeting {
    pub key: OnceLock<MessageGroupKey>,
    pub owner: OnceLock<u64>,
    pub barrier: Barrier,
}

impl Meeting {
    pub fn of(nodes: usize) -> Arc<Self> {
        Arc::new(Self {
            key: OnceLock::new(),
            owner: OnceLock::new(),
            barrier: Barrier::new(nodes),
        })
    }

    pub async fn meet(&self) {
        let _ = self.barrier.wait().await;
    }

    pub fn key(&self) -> MessageGroupKey {
        *self.key.get().expect("the owner created the group first")
    }

    pub fn owner(&self) -> u64 {
        *self.owner.get().expect("the owner connected first")
    }
}

/// One signed-in account, sending group commands as it is told to.
pub struct Account {
    pub remote: NodeRemote<StackedRatchet>,
    pub conn: CitadelClientServerConnection<StackedRatchet>,
}

impl Account {
    pub async fn sign_up(
        remote: NodeRemote<StackedRatchet>,
        server: SocketAddr,
        role: &str,
    ) -> Result<Self, NetworkError> {
        let name = format!("{role}_{}", &uuid::Uuid::new_v4().to_string()[..8]);
        let trust = CertVerification::SelfSignedAccepted;
        let _ = remote
            .register_with_defaults(server, name.as_str(), name.as_str(), PASSWORD, trust)
            .await?;
        let conn = connect(&remote, &name).await?;
        Ok(Self { remote, conn })
    }

    pub fn cid(&self) -> u64 {
        self.conn.cid
    }

    /// Founds a Private group that invites nobody, for everyone at `meeting` to find.
    pub async fn found(&self, meeting: &Meeting) -> Result<GroupChannel, NetworkError> {
        let options = MessageGroupOptions::default();
        let channel = self.conn.create_group_with_options(None, options).await?;
        let _ = meeting.key.set(channel.key());
        let _ = meeting.owner.set(self.cid());
        meeting.meet().await;
        Ok(channel)
    }

    fn command(&self, command: GroupBroadcast) -> NodeRequest {
        NodeRequest::GroupBroadcastCommand(GroupBroadcastCommand {
            session_cid: self.cid(),
            command,
        })
    }

    pub async fn send(&self, command: GroupBroadcast) -> Result<(), NetworkError> {
        let _ = self.remote.send(self.command(command)).await?;
        Ok(())
    }

    /// The server's first answer to `command`.
    pub async fn ask(&self, command: GroupBroadcast) -> Result<GroupBroadcast, NetworkError> {
        let request = self.command(command);
        let mut answers = self.remote.send_callback_subscription(request).await?;
        let answer = tokio::time::timeout(REJOIN_DEADLINE, answers.next()).await;
        match answer.expect("the server never answered") {
            Some(NodeResult::GroupEvent(GroupEvent { event, .. })) => Ok(event),
            other => panic!("not an answer to a group command: {other:?}"),
        }
    }

    /// Asks to join `key`; the request is with its owner when this returns.
    pub async fn ask_to_join(&self, key: MessageGroupKey, sender: u64) -> Result<(), NetworkError> {
        let answer = self
            .ask(GroupBroadcast::RequestJoin { sender, key })
            .await?;
        assert!(
            matches!(
                answer,
                GroupBroadcast::RequestJoinPending { result: Ok(()), .. }
            ),
            "the request did not reach the owner: {answer:?}"
        );
        Ok(())
    }

    /// Owner: accepts the next account to ask. Returns who the server said it was.
    pub async fn approve_next(&self, channel: &mut GroupChannel) -> Result<u64, NetworkError> {
        let target = next_join_request(channel).await;
        let key = channel.key();
        self.send(GroupBroadcast::AcceptMembership { target, key })
            .await?;
        Ok(target)
    }
}

/// The account the owner is told asks to join, on its group channel (the protocol forwards a
/// group's signals to the channel open for it).
pub async fn next_join_request(channel: &mut GroupChannel) -> u64 {
    tokio::time::timeout(REJOIN_DEADLINE, async {
        loop {
            match channel.recv().await {
                Some(GroupBroadcastPayload::Event {
                    payload: GroupBroadcast::RequestJoin { sender, .. },
                }) => return sender,
                Some(_) => continue,
                None => panic!("the group channel closed before the join request"),
            }
        }
    })
    .await
    .expect("the owner never received the join request")
}

/// A group channel, if one opens while an account that must get none could still be let in.
pub async fn channel_opened(events: &mut Events) -> Option<GroupChannel> {
    let opened = tokio::time::timeout(NO_CHANNEL, async {
        while let Some(event) = events.recv().await {
            if let NodeResult::GroupChannelCreated(GroupChannelCreated { channel, .. }) = event {
                return channel;
            }
        }
        panic!("the event stream ended");
    });
    opened.await.ok()
}
