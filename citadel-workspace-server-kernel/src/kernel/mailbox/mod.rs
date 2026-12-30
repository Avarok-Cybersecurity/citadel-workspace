//! The mailbox, the device directory and forwarding (MultipathMessenger part 3) on each member's C2S
//! session: frames tagged as server operations (`citadel_multipath::server::is_server_frame`)
//! are answered by `citadel_multipath::server::Service`; every other frame is the workspace
//! protocol, as before.
//!
//! Where the mailbox is kept is the host's (`MailboxHost`): a native server keeps it in its account
//! backend (`native`, `kv`), a tenant's Durable Object in its SQLite storage, and the object also wakes a
//! device whose app is closed. The limits are `[mailbox]` in kernel.toml (`config`), required.

mod catch_up;
pub mod config;
mod host;
pub mod kv;
pub mod native;
pub mod rows;
mod sessions;
pub mod sql;
pub mod stored;
pub mod verifier;

pub use host::{CatchUp, MailboxHost};
pub use sessions::SessionMailbox;

use crate::kernel::server_identity::ServerIdentity;
use citadel_multipath::server::{
    is_server_frame, refuse, tell_watchers, MailboxLimits, Refusal, Router, StoreError,
};
use citadel_multipath::{Cid, DeviceId};
use sessions::Sessions;
use std::sync::Arc;

/// The kernel's mailbox: its host, its limits, and the sessions it can forward to.
#[derive(Clone)]
pub struct KernelMailbox {
    host: Arc<dyn MailboxHost>,
    limits: MailboxLimits,
    sessions: Sessions,
    keys: verifier::CertifiedKeys,
    identity: Arc<ServerIdentity>,
}

impl KernelMailbox {
    /// `keys` decides which published device keys are accepted (`verifier`); `identity` signs
    /// what wakes a device something was deposited for (`catch_up`).
    pub fn new(
        host: Arc<dyn MailboxHost>,
        limits: MailboxLimits,
        keys: verifier::CertifiedKeys,
        identity: Arc<ServerIdentity>,
    ) -> Self {
        Self {
            host,
            limits,
            sessions: Sessions::default(),
            keys,
            identity,
        }
    }

    /// A native server's: kept in `kv`, its account backend, with no way to wake a closed app.
    pub fn native(
        kv: Arc<dyn kv::MailboxKv>,
        limits: MailboxLimits,
        keys: verifier::CertifiedKeys,
        identity: Arc<ServerIdentity>,
    ) -> Self {
        Self::new(
            Arc::new(native::NativeMailbox::new(kv, limits.quota)),
            limits,
            keys,
            identity,
        )
    }

    /// A session of `user_id`'s, speaking for `device` (`session_device`), joins: envelopes
    /// forwarded to that device reach it until the returned value is dropped.
    pub fn open(&self, user_id: &str, device: DeviceId) -> SessionMailbox {
        SessionMailbox::open(self, user_id, device)
    }

    /// Account `cid` revoked `devices` (`NodeResult::DevicesRevoked`): each one's box and
    /// everything in it go, and deposits to it are refused. Every device is tried; the first
    /// failure is returned. Every live session holding the account's listing is then told it
    /// changed, whatever the boxes' fate (`citadel_multipath::server::notice`).
    pub async fn revoke(
        &self,
        cid: u64,
        devices: &[citadel_sdk::prelude::device_cert::DeviceId],
    ) -> Result<(), StoreError> {
        let mut first = Ok(());
        for device in devices {
            let revoked = self.host.revoke(session_device(cid, *device)).await;
            if first.is_ok() {
                first = revoked;
            }
        }
        tell_watchers(&self.sessions, Cid(cid));
        first
    }

    /// Account `cid` is gone: every box of its devices goes, with the keys they published.
    pub async fn forget_account(&self, cid: u64) -> Result<(), StoreError> {
        for (device, _) in self.host.devices(Cid(cid)).await? {
            self.host.revoke(device).await?;
        }
        tell_watchers(&self.sessions, Cid(cid));
        Ok(())
    }

    /// Whether any session signed in as `user_id` is live.
    pub fn is_live(&self, user_id: &str) -> bool {
        !self.sessions.of_user(user_id).is_empty()
    }

    /// Forward `frame` to every live session signed in as `user_id`; how many took it.
    pub fn tell_user(&self, user_id: &str, frame: &[u8]) -> usize {
        let sessions = self.sessions.of_user(user_id).into_iter();
        sessions
            .filter(|session| self.sessions.forward(*session, frame.to_vec()))
            .count()
    }
}

/// The device a C2S session speaks for: the one place a session becomes a `DeviceId`. A session
/// is `(cid, device)`, the device it signed in as (`ConnectSuccess::device`); several of one
/// account's may be live at once, each with its own box.
pub fn session_device(cid: u64, device: citadel_sdk::prelude::device_cert::DeviceId) -> DeviceId {
    DeviceId {
        cid: Cid(cid),
        device,
    }
}

/// The device as its push registration and its notices name it: the certified device id in 32
/// lowercase hex (the agent's `device_id_hex`).
pub fn device_hex(dev: DeviceId) -> String {
    dev.device.iter().map(|b| format!("{b:02x}")).collect()
}

/// The frames answering `frame` if it is a server operation, `None` if it is anything else.
/// `session` is the connection's mailbox, `None` on a server that hosts none; `within_rate` is the
/// connection's rate limiter's verdict, which server operations share with every other frame.
pub async fn answer(
    session: Option<&SessionMailbox>,
    frame: &[u8],
    within_rate: bool,
) -> Option<Vec<Vec<u8>>> {
    if !is_server_frame(frame) {
        return None;
    }
    let reply = match session {
        None => refuse(frame, Refusal::Unavailable),
        Some(_) if !within_rate => refuse(frame, Refusal::RateLimited),
        Some(session) => session.answer(frame).await,
    };
    Some(reply.into_iter().collect())
}
