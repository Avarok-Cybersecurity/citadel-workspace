//! A media session that goes from one window of a session to another: who holds it, and what
//! the window it left is told. The decision is ownership.rs's; this is its effect.

use super::ownership::Held;
use crate::kernel::media::{Binding, MediaSession, OfConnection};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceResponse, MediaCloseReason, MediaSessionClosed,
};
use citadel_sdk::prelude::{Ratchet, SecBuffer};
use uuid::Uuid;

/// The window holding a peer's media session, and whether its connection is still there, read
/// before the map is locked for writing: no lock is taken under another.
pub(super) struct Holder {
    window: Option<Uuid>,
    connected: bool,
}

impl Holder {
    pub(super) fn read<T: IOInterface, R: Ratchet>(
        this: &CitadelWorkspaceService<T, R>,
        cid: u64,
        peer_cid: u64,
    ) -> Self {
        let window = {
            let map = this.server_connection_map.read();
            map.get(&cid)
                .and_then(|conn| conn.peers.get(&peer_cid))
                .and_then(|peer| peer.media.as_ref())
                .map(|session| session.owner())
        };
        let connected =
            window.is_some_and(|window| this.tx_to_localhost_clients.read().contains_key(&window));
        Self { window, connected }
    }

    /// `session` as ownership.rs judges it. It is confirmed only when it can still deliver both
    /// ways, on the connection the peer is reached by (`current`). A holder that changed since
    /// it was read is taken as still there: the open is refused and asked again, never handed a
    /// session on a guess.
    pub(super) fn held<S>(&self, session: &MediaSession<S>, current: OfConnection) -> Held
    where
        S: futures::Stream<Item = SecBuffer> + Unpin + Send + 'static,
    {
        Held {
            owner: session.owner(),
            owner_connected: self.window != Some(session.owner()) || self.connected,
            can_deliver: session.can_deliver() && session.binding().is_on(current),
        }
    }
}

/// Tells window `from` that its media session with `peer_cid` went to another window.
pub(super) fn tell_moved<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    from: Uuid,
    cid: u64,
    peer_cid: u64,
    binding: Binding,
) {
    let closed = InternalServiceResponse::MediaSessionClosed(MediaSessionClosed {
        cid,
        peer_cid,
        reason: Some(MediaCloseReason::MovedToAnotherWindow),
        binding: Some(binding.wire()),
        request_id: None,
    });
    if let Some(to_window) = this.tx_to_localhost_clients.read().get(&from) {
        let _ = to_window.send(closed);
    }
}
