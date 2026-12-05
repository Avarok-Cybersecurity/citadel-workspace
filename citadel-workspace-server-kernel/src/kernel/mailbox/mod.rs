//! The mailbox, the device directory and forwarding (MultipathMessenger part 3) on each member's C2S
//! session: frames tagged as server operations (`citadel_multipath::server::is_server_frame`)
//! are answered by `citadel_multipath::server::Service`; every other frame is the workspace
//! protocol, as before.
//!
//! Where the mailbox is kept is the host's (`MailboxHost`): a native server keeps it in memory
//! (`native`), a tenant's Durable Object in its SQLite storage, and the object also wakes a
//! device whose app is closed. The limits are `[mailbox]` in kernel.toml (`config`), required.

pub mod config;
mod host;
pub mod native;
mod sessions;
pub mod sql;

pub use host::MailboxHost;
pub use sessions::SessionMailbox;

use citadel_multipath::server::{is_server_frame, refuse, MailboxLimits, Refusal};
use sessions::Sessions;
use std::sync::Arc;

/// The kernel's mailbox: its host, its limits, and the sessions it can forward to.
#[derive(Clone)]
pub struct KernelMailbox {
    host: Arc<dyn MailboxHost>,
    limits: MailboxLimits,
    sessions: Sessions,
}

impl KernelMailbox {
    pub fn new(host: Arc<dyn MailboxHost>, limits: MailboxLimits) -> Self {
        Self {
            host,
            limits,
            sessions: Sessions::default(),
        }
    }

    /// A native server's: kept in memory, with no way to wake a closed app.
    pub fn native(limits: MailboxLimits) -> Self {
        Self::new(Arc::new(native::NativeMailbox::new(limits.quota)), limits)
    }

    /// `user_id`'s session `cid` joins: envelopes forwarded to its device reach it until the
    /// returned value is dropped.
    pub fn open(&self, user_id: &str, cid: u64) -> SessionMailbox {
        SessionMailbox::open(self, user_id, cid)
    }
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
