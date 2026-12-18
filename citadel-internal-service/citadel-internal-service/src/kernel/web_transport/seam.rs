//! Where reattach v3 plugs in. Nothing here is implemented or called yet.
//!
//! v3 resumes a Citadel session on a new link without a ratchet reset (0-RTT resumption), and is
//! being generalised beyond C2S to P2P and relayed P2P, transport-agnostic (owner, 2026-12-18).
//! So the seam names no C2S type: it takes any link a session could resume onto. A measured
//! WebTransport edge (`standby`) is one candidate; a TURN allocation or a direct QUIC path would be
//! others. Until v3 exists, `WebTransportUpgrade::Measure` measures and reports, and the session
//! stays where it is.

use futures::future::BoxFuture;

/// A link a session could be resumed onto, of any transport and any kind of path.
pub trait ResumableLink: Send + Sync {
    /// What the view calls it, e.g. "WebTransport via Avarok relay 1".
    fn describe(&self) -> String;
}

/// v3's migrate call: move session `cid` onto `link` make-before-break, at a message boundary,
/// draining the old link; `Err` leaves the session where it was.
pub trait SessionMigrator: Send + Sync {
    fn migrate(
        &self,
        cid: u64,
        link: Box<dyn ResumableLink>,
    ) -> BoxFuture<'static, Result<(), String>>;
}
