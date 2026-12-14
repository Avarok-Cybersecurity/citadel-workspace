//! One ILM per signed-in account, hosted by the agent.
//!
//! ILM must run in exactly one place per CID: the receiver's per-source delivery
//! frontier treats a second ILM's lower id sequence as duplicates, and each ILM
//! rewrites its whole tracker map. Hosting it here, rather than in a browser
//! window, is what lets every window of an account be an equal subscriber, and
//! lets the account receive with no window open at all
//! (citadel-workspace `docs/plans/multi-window-sessions.md`, mw3).
//!
//! The pieces are the connector's, over the agent's own I/O:
//! * storage: the connector's `CitadelWorkspaceBackend` over [`AgentChannel`],
//!   which answers its LocalDB requests in-process;
//! * wire: the connector's `wire` module, both ways, so every agent writes and
//!   reads the same frames;
//! * transport: the session's peer sinks ([`AgentTransport`]);
//! * delivery: [`AgentDelivery`], to the windows attached to the session.
//!
//! The agent's own effects are reached through [`HostIo`], so everything here is
//! tested against a double with no SDK and no sockets.

mod acks;
mod automatic;
mod backlog;
mod channel;
mod delivery;
mod host;
mod invite_wake;
mod io;
mod letting_go;
mod listing_notice;
pub(crate) mod own_mailbox;
mod own_sync;
mod peer_mailbox;
mod queues;
mod refusal;
mod registry;
pub(crate) mod rising;
mod roster;
mod roster_io;
pub(crate) mod sending;
mod set_aside;
mod transport;
pub(crate) mod wake;
mod wake_io;

#[cfg(test)]
mod tests;

pub(crate) use backlog::{held_chat_ids, pending_by_peer};
pub(crate) use own_mailbox::{is_frame as is_ilm_frame, MailboxCopy};
pub(crate) use registry::{IlmRegistry, AGENT_PACING};
pub(crate) use wake::is_wake_body;

use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MessageNotification,
};
use citadel_user::device_cert::DeviceId;
use futures::future::BoxFuture;

/// What an account's ILM needs from the agent around it.
pub(crate) trait HostIo: Send + Sync + 'static {
    /// Answer a LocalDB (or Batched) request for the account's own store.
    fn local_db(
        &self,
        request: InternalServiceRequest,
    ) -> BoxFuture<'static, InternalServiceResponse>;
    /// Put an encoded frame (`InternalServiceRequest::Message`) on the peer link.
    fn send_frame(&self, request: InternalServiceRequest)
        -> BoxFuture<'static, Result<(), String>>;
    /// The peers this account has a live P2P link to right now, each with the device of the
    /// peer's account that link reaches.
    fn connected_peers(&self, cid: u64) -> Vec<(u64, DeviceId)>;
    /// Hand a delivered message on. `false` means nobody took it, and ILM keeps
    /// it to deliver again.
    fn deliver(&self, cid: u64, notification: MessageNotification) -> BoxFuture<'static, bool>;
    /// The peer's ILM acknowledged these chat messages of `cid`'s: record them delivered.
    /// `Err` means it was not recorded, and ILM reports them again.
    fn acknowledged(
        &self,
        cid: u64,
        peer_cid: u64,
        message_ids: Vec<String>,
    ) -> BoxFuture<'static, Result<(), String>>;
    /// The devices of account `of` that `cid`'s messenger admits now: listed by the server and
    /// verified under `of`'s pinned identity (kernel/multipath/admission.rs); this device not.
    fn admitted_devices(
        &self,
        cid: u64,
        of: u64,
    ) -> BoxFuture<'static, Result<Vec<DeviceId>, String>>;
    /// The devices on the newest revocation list `cid` verified for account `of`.
    fn revoked_devices(&self, cid: u64, of: u64) -> Vec<DeviceId>;
    /// The device this agent is of account `cid`: its certificate's, or the first device.
    fn own_device(&self, cid: u64) -> DeviceId;
    /// A row of account `cid`'s `queue` could not be read and was set aside (set_aside.rs).
    fn set_aside(
        &self,
        cid: u64,
        queue: intersession_layer_messaging::QueueKind,
        peer_cid: Option<u64>,
    );
    /// As account `cid`, deposit `body` for every verified device of account `to` other than
    /// this one: `cid` itself for its other devices, or a member it wakes (wake.rs). Sent until
    /// acknowledged, or with `ttl_ms` until then at most.
    fn mailbox_deposit(
        &self,
        cid: u64,
        to: u64,
        body: Vec<u8>,
        ttl_ms: Option<u64>,
    ) -> BoxFuture<'static, Result<(), String>>;
    /// The server now holds these chat messages of `cid`'s for a device of `peer_cid`'s that no
    /// live link reached (peer_mailbox.rs): recorded on each, without waiting on it, as ILM's
    /// send path calls this.
    fn held_by_server(&self, cid: u64, peer_cid: u64, message_ids: Vec<String>);
    /// Whether `peer` is a registered peer of `cid`'s: only a peer's deposits are read. Not
    /// known (the registry unreadable) is not one.
    fn is_peer(&self, cid: u64, peer: u64) -> BoxFuture<'static, Result<bool, String>>;
    /// What the mailbox holds for this device of `cid`, not yet committed.
    fn mailbox_take(&self, cid: u64) -> BoxFuture<'static, Result<Vec<MailboxCopy>, String>>;
    /// Keep each sender's items through the seq given: the mailbox lets them go.
    fn mailbox_commit(
        &self,
        cid: u64,
        through: Vec<(u64, DeviceId, u64)>,
    ) -> BoxFuture<'static, Result<(), String>>;
    /// A message another device of `cid` sent, to the account in `notification.peer_cid`.
    /// `false` means it was not recorded, and ILM delivers it again.
    fn deliver_own_copy(
        &self,
        cid: u64,
        notification: MessageNotification,
    ) -> BoxFuture<'static, bool>;
}
