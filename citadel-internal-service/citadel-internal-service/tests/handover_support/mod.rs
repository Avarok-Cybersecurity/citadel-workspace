//! Helpers for `accounts_come_back_to_the_installed_agent.rs`: a user whose account two agents run
//! in turn, each on a store of its own, and what they say and hear.

pub mod following;
pub mod held;
pub mod shows;

use crate::agent_process::AgentProcess;
use crate::supervised::{interest, spawn_agent_as, spawn_agent_for, Window};
use crate::support::{expect, open, sign_in_after_restart, temp_store, Stream};
use citadel_internal_service::kernel::handover::Standby;
use citadel_internal_service::kernel::kept_sessions::MemoryShelf;
use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_connector::connector::WrappedSink;
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{
    AccountRecords, ConversationEventKind, InternalServiceRequest, InternalServiceResponse,
    LeaseHolder, MessageType, SecurityLevel, WriterLease,
};
use citadel_sdk::prelude::BackendType;
use std::error::Error;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

pub type Sink = WrappedSink<TcpIOInterface>;
pub type Done = Result<(), Box<dyn Error>>;

pub struct User {
    pub server: String,
    pub name: String,
}

impl User {
    /// An agent of theirs on `store`, signed in.
    pub async fn on(&self, store: &Path) -> Result<(Window, AgentProcess), Box<dyn Error>> {
        self.signed_in(agent_process(store).await?).await
    }

    /// The same, on an agent that gives its accounts away when asked, as the browser's does.
    pub async fn on_the_browsers(
        &self,
        store: &Path,
    ) -> Result<(Window, AgentProcess), Box<dyn Error>> {
        let store = store.to_path_buf();
        let spawn = move || async move {
            let policy = Some(AGENT_SUPERVISOR);
            spawn_agent_as::<PageTcp>(&store, policy, |agent| agent.playing_the_browser()).await
        };
        self.signed_in(AgentProcess::start(spawn).await?).await
    }

    async fn signed_in(
        &self,
        (agent, process): (SocketAddr, AgentProcess),
    ) -> Result<(Window, AgentProcess), Box<dyn Error>> {
        let (mut sink, mut stream) = reached(agent).await?;
        let cid = sign_in_after_restart(&mut sink, &mut stream, &self.server, &self.name).await?;
        Ok((window((sink, stream), cid), process))
    }
}

/// An agent on `store`, as a process of its own: ended by `stopped`, it can be started again.
pub async fn agent_process(store: &Path) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>> {
    let store = store.to_path_buf();
    let spawn =
        move || async move { spawn_agent_for::<PageTcp>(&store, Some(AGENT_SUPERVISOR)).await };
    AgentProcess::start(spawn).await
}

pub fn window((sink, stream): (Sink, Stream), cid: u64) -> Window {
    Window { sink, stream, cid }
}

pub async fn reached(agent: SocketAddr) -> Result<(Sink, Stream), Box<dyn Error>> {
    tokio::time::sleep(Duration::from_millis(200)).await;
    open(agent).await
}

pub async fn stopped(window: Window, process: AgentProcess) -> Done {
    drop(window);
    process.exit().await
}

/// `window` has the chat with `peer` open, which has its agent dial them.
pub async fn opens_chat(window: &mut Window, peer: u64) -> Done {
    let wanted = interest(window.cid, peer, Uuid::new_v4());
    common::send(&mut window.sink, wanted).await
}

pub async fn says(from: &mut Window, to: u64, what: &str) -> Done {
    let request = InternalServiceRequest::ConversationSend {
        request_id: Uuid::new_v4(),
        cid: from.cid,
        peer_cid: to,
        content: what.into(),
        message_type: MessageType::Text,
        reply_to: None,
        mentions: None,
        attachments: None,
        document_id: None,
        document_title: None,
        link_preview: None,
        security_level: SecurityLevel::Standard,
    };
    common::send(&mut from.sink, request).await?;
    expect(&mut from.stream, |r| {
        matches!(r, InternalServiceResponse::ConversationUpdated(_)).then_some(())
    })
    .await
}

/// The next `count` messages `window` shows from someone else, in the order they came.
pub async fn hears(window: &mut Window, count: usize) -> Result<Vec<String>, Box<dyn Error>> {
    let me = window.cid;
    let mut heard = Vec::new();
    while heard.len() < count {
        let one = expect(&mut window.stream, |r| match r {
            InternalServiceResponse::ConversationEvent(e)
                if e.kind == ConversationEventKind::Appended =>
            {
                let message = e.message?;
                (message.sender_cid != me).then_some(message.content)
            }
            _ => None,
        });
        heard.push(
            one.await
                .map_err(|e| format!("heard {heard:?}, then: {e}"))?,
        );
    }
    Ok(heard)
}

pub async fn both_say(alice: &mut Window, bob: &mut Window, n: u32) -> Done {
    opens_chat(alice, bob.cid).await?;
    // In turn: what arrives while `says` waits for its answer is not looked at.
    says(alice, bob.cid, &format!("a{n}")).await?;
    assert_eq!(hears(bob, 1).await?, [format!("a{n}")]);
    says(bob, alice.cid, &format!("b{n}")).await?;
    assert_eq!(hears(alice, 1).await?, [format!("b{n}")]);
    Ok(())
}

pub fn copied(from: &Path) -> Result<PathBuf, Box<dyn Error>> {
    fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            let target = to.join(entry.file_name());
            match entry.file_type()?.is_dir() {
                true => copy(&entry.path(), &target)?,
                false => drop(std::fs::copy(entry.path(), target)?),
            }
        }
        Ok(())
    }
    let to = temp_store();
    copy(from, &to)?;
    Ok(to)
}

/// `store`'s account was last known to belong to `holder`, whose lease has run out. The browser's
/// agent took its own after the installed one's.
pub fn lapsed(store: &Path, holder: LeaseHolder) -> Done {
    let generation = match holder {
        LeaseHolder::InstalledAgent => 1,
        LeaseHolder::InPageAgent => 2,
    };
    lapsed_at(store, holder, generation)
}

fn lapsed_at(store: &Path, holder: LeaseHolder, generation: u64) -> Done {
    let lease = WriterLease {
        holder,
        generation,
        expires_at_ms: 1,
    };
    let manifest = serde_json::json!({ "lease": lease, "stamps": [] });
    std::fs::create_dir_all(store.join("handover"))?;
    std::fs::write(store.join("handover/handover.json"), manifest.to_string())?;
    Ok(())
}

/// What the browser has in `browsers`, which it wrote under a lease taken just now.
pub async fn records_of_now(browsers: &Path) -> Result<AccountRecords, Box<dyn Error>> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?;
    let even = u64::try_from(now.as_millis())? & !1;
    lapsed_at(browsers, LeaseHolder::InPageAgent, even)?;
    exported(browsers).await
}

pub async fn records_of(browsers: &Path) -> Result<AccountRecords, Box<dyn Error>> {
    lapsed(browsers, LeaseHolder::InPageAgent)?;
    exported(browsers).await
}

async fn exported(browsers: &Path) -> Result<AccountRecords, Box<dyn Error>> {
    let backend = BackendType::Filesystem(browsers.to_string_lossy().into_owned());
    let standby = Standby::open(backend, Arc::new(MemoryShelf::default())).await?;
    let export = InternalServiceRequest::ExportAccountRecords {
        request_id: Uuid::new_v4(),
        renew_lease_for_ms: None,
        with_page_values: true,
        with_file_keys: true,
        only_kept_sessions: false,
    };
    match standby.answer(export).await {
        Some(InternalServiceResponse::AccountRecordsExported(done)) => Ok(done.records),
        other => Err(format!("{other:?}").into()),
    }
}
