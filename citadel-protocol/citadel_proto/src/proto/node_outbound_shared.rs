//! What the outbound request handler shares with the helpers that answer its requests.

use super::*;

/// The handler's state, lent to the helpers that answer its requests.
pub(super) struct OutboundContext<'a, R: Ratchet, T: PlatformOps> {
    pub(super) local_node_type: NodeType,
    pub(super) session_manager: &'a CitadelSessionManager<R, T>,
    pub(super) listener_underlying_proto: &'a ServerMode<T>,
    pub(super) local_nat_type: &'a NatType,
    pub(super) default_client_config: &'a T::ClientConfig,
    pub(super) to_kernel_tx: &'a UnboundedSender<NodeResult<R>>,
    pub(super) in_flight_connects: &'a InFlightConnects,
}

impl<R: Ratchet, T: PlatformOps> Clone for OutboundContext<'_, R, T> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<R: Ratchet, T: PlatformOps> Copy for OutboundContext<'_, R, T> {}

/// Report a synchronous rejection of an outbound request.
///
/// `cid_opt` must carry the CID of the request being rejected, or the
/// error never reaches the caller waiting on it. `send_callback_subscription`
/// registers its listener under `CallbackKey { ticket, session_cid:
/// request.session_cid() }`, and `session_cid()` is `Some` for
/// PeerCommand, ReKey, SendObject, PullObject, DeleteObject,
/// GroupBroadcastCommand, Deregister and Disconnect. `listener_for`
/// refuses to match a cid-less result against a listener that expects
/// one, so an
/// error stamped `None` fell through to the kernel's default handler,
/// the subscription received nothing, and the SDK loops awaiting it
/// never terminated: their stream only ends when the receiver drops, and
/// the receiver is what the hung caller is holding.
///
/// So `register_to_peer` on a session that is no longer Connected, or
/// `create_group` for a CID no longer in the session map, parked a tokio
/// task and a callback-map entry permanently, and the real reason
/// (SessionNotConnected, DispatchSessionNotFound) never reached anyone.
pub(super) fn send_error<K: Ratchet>(
    to_kernel_tx: &UnboundedSender<NodeResult<K>>,
    ticket_id: Ticket,
    cid_opt: Option<u64>,
    err: NetworkError,
) -> Result<(), NetworkError> {
    let err = err.into_string();
    if to_kernel_tx
        .unbounded_send(NodeResult::InternalServerError(InternalServerError {
            ticket_opt: Some(ticket_id),
            cid_opt,
            message: err.clone(),
        }))
        .is_err()
    {
        log::error!(target: "citadel", "TO_KERNEL_TX Error: {err:?}");
        Err(error!(ErrorCode::KernelDisconnected))
    } else {
        Ok(())
    }
}

/// Runs a session the request loop started, reporting its failure, or the failure to
/// start it, to the caller waiting on `ticket_id`.
pub(super) async fn run_initiated<K: Ratchet>(
    initiated: Result<impl std::future::Future<Output = Result<(), NetworkError>>, NetworkError>,
    to_kernel_tx: &UnboundedSender<NodeResult<K>>,
    ticket_id: Ticket,
    cid_opt: Option<u64>,
) {
    let outcome = match initiated {
        Ok(session) => session.await,
        Err(err) => Err(err),
    };
    if let Err(err) = outcome {
        // Only fails once the kernel is gone, which the request loop reports itself.
        let _ = send_error(to_kernel_tx, ticket_id, cid_opt, err);
    }
}
