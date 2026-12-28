//! An account held on an agent that does not know whose program connects, with a server that is not
//! its own answering at its address.

use crate::handover::following::{export, TTL_MS};
use crate::identity::spawn_identity_agent_for;
use crate::restart::{listener, stop, Host, Running};
use crate::support::temp_store;
use citadel_internal_service::kernel::identity::identity_store_for;
use citadel_internal_service::kernel::p2p_kex::{KexStores, MemoryPeerKeyStore};
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::{BindableInterface, PageTcp};
use citadel_internal_service_types::{AccountRecordKey, InternalServiceResponse};
use citadel_sdk::prelude::BackendType;
use common::pq::{username, PASSWORD};
use common::pq_accounts::password_offer;
use common::pq_window::Window;
use std::collections::BTreeSet;
use std::error::Error;
use std::net::{SocketAddr, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub const OTHER_PASSWORD: &str = "not-the-persons-password";

pub async fn agent<I: BindableInterface>(store: &Path) -> Result<SocketAddr, Box<dyn Error>> {
    let kex = KexStores {
        pins: Arc::new(MemoryPeerKeyStore::default()),
        standings: Arc::new(MemoryPeerKeyStore::default()),
        mailbox_keys: Arc::new(MemoryPeerKeyStore::default()),
    };
    // Where a copy is lent from, as the binary has it.
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    let identity = identity_store_for(&backend)?;
    Ok(spawn_identity_agent_for::<I>(store, identity, kex, None)
        .await?
        .0)
}

/// An account signed out on `agent`, and a server that is not its own answering at its address,
/// where somebody else has an account of the same name.
pub struct Held {
    pub agent: SocketAddr,
    pub store: PathBuf,
    pub at: SocketAddr,
    pub name: String,
    pub cid: u64,
    pub others: Window,
    _server: Running,
}

pub async fn held() -> Result<Held, Box<dyn Error>> {
    common::setup_log();
    let (own, at) = Host::new().start(listener()?);
    let store = temp_store();
    let agent_here = agent::<PageTcp<false>>(&store).await?;
    let name = username("held");
    let mut page = Window::open(agent_here).await?;
    let _registered = page.register(at, &name, PASSWORD).await??;
    let cid = page.sign_in(at, &name, &password_offer()).await??;
    page.disconnect(cid).await?;
    drop(page);
    stop(own).await;

    let mut other = Host::new();
    other.seed = [0x17; 32];
    let (server, _) = other.start(TcpListener::bind(at)?);
    let mut others = Window::open(agent::<PageTcp>(&temp_store()).await?).await?;
    let theirs = others.register(at, &name, OTHER_PASSWORD).await??;
    assert_eq!(theirs.cid, cid, "one name is one number on every server");
    Ok(Held {
        agent: agent_here,
        store,
        at,
        name,
        cid,
        others,
        _server: server,
    })
}

/// The accounts whose records `page` is lent.
pub async fn lent_to(page: &mut Window) -> Result<BTreeSet<u64>, Box<dyn Error>> {
    let request = export(Some(TTL_MS));
    let id = *request.request_id().ok_or("a request with no id")?;
    page.send(request).await?;
    let answer = page.next_of(id).await?;
    let InternalServiceResponse::AccountRecordsExported(copy) = answer else {
        return Err(format!("no copy: {answer:?}").into());
    };
    let of = |key: &AccountRecordKey| match key {
        AccountRecordKey::Account { cid }
        | AccountRecordKey::MailboxKey { cid }
        | AccountRecordKey::KeptSession { cid } => Some(*cid),
        _ => None,
    };
    let kept = copy
        .records
        .records
        .iter()
        .filter(|one| one.bytes.is_some());
    Ok(kept.filter_map(|one| of(&one.key)).collect())
}
