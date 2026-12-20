//! Where reattach v3 plugs in: its Migrate moves a live session onto another link,
//! make-before-break, with no ratchet reset.
//!
//! The seam names no C2S type: it takes any link a session could resume onto. A measured
//! WebTransport edge (`carrier::EdgeLink`) is one; the session's own WebSocket
//! (`carrier::HomeLink`) is where it goes back to. A TURN allocation or a direct QUIC path
//! would be others, once v3 reaches P2P.

use citadel_sdk::prelude::{MigrateFailure, MigratePath};
use futures::future::BoxFuture;
use std::time::Duration;

/// A link a session could be resumed onto, of any transport and any kind of path.
pub trait ResumableLink: Send + Sync {
    /// What the view and the log call it, e.g. "WebTransport via Avarok relay 1".
    fn describe(&self) -> String;
    /// How the protocol dials it.
    fn path(&self) -> MigratePath;
}

/// v3's Migrate, and the session's own round trip that decides it.
pub trait SessionMigrator: Send + Sync {
    /// Moves session `cid` onto `link`, at a message boundary, draining the old link; `Err`
    /// leaves the session where it was.
    fn migrate(
        &self,
        cid: u64,
        link: Box<dyn ResumableLink>,
    ) -> BoxFuture<'static, Result<(), MigrateFailure>>;

    /// One authenticated round trip of session `cid` over whichever link carries it now;
    /// `None` when none came back within `timeout`.
    fn round_trip(&self, cid: u64, timeout: Duration) -> BoxFuture<'static, Option<Duration>>;
}
