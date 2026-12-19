//! The server's primary listener: every inbound stream handed to the session manager.

use super::*;

impl<R: Ratchet, T: PlatformOps> CitadelNode<R, T> {
    /// In impersonal mode, each hypernode needs to check for incoming connections on the primary port.
    /// Once a TcpStream is established, it is passed into the underlying HdpSessionManager and a Session
    /// is created to handle the stream.
    /// In personal mode, if a new connection needs to be forged with another node, then a new SO_REUSE socket
    /// will need to be created that is bound to the local primary port and connected to the adjacent hypernode's
    /// primary port. That socket will be created in the underlying HdpSessionManager during the connection process
    pub(super) async fn listen_primary(
        server: CitadelNode<R, T>,
        _tt: TimeTracker,
        to_kernel: UnboundedSender<NodeResult<R>>,
        server_only_session_init_settings: ServerOnlySessionInitSettings,
    ) -> Result<(), NetworkError> {
        let primary_port_future = {
            let mut this = inner_mut!(server);
            let listener = this.primary_socket.take().unwrap().into_inner();
            let bind_address = this.bind_address.clone().unwrap();
            let session_manager = this.session_manager.clone();
            let local_nat_type = this.nat_type.clone();
            drop(this);
            Self::primary_session_creator_loop(
                bind_address,
                to_kernel,
                local_nat_type,
                session_manager,
                listener,
                server_only_session_init_settings,
            )
        };

        primary_port_future.await
    }

    async fn primary_session_creator_loop(
        local_bind_addr: T::Addr,
        to_kernel: UnboundedSender<NodeResult<R>>,
        local_nat_type: NatType,
        session_manager: CitadelSessionManager<R, T>,
        mut socket: EarlyAccepted<T::Listener>,
        server_only_session_init_settings: ServerOnlySessionInitSettings,
    ) -> Result<(), NetworkError> {
        loop {
            match socket.next().await {
                Some(Ok((stream, peer_addr))) => {
                    log::trace!(target: "citadel", "Received stream from {peer_addr:?}");
                    let local_bind_addr = T::to_socket_addr(&local_bind_addr);
                    let peer_addr = T::to_socket_addr(&peer_addr);

                    log::trace!(target: "citadel", "[Server] Starting connection with remote={peer_addr:?}");

                    match session_manager.process_new_inbound_connection(
                        local_bind_addr,
                        local_nat_type.clone(),
                        peer_addr,
                        stream,
                        server_only_session_init_settings.clone(),
                    ) {
                        Ok(session) => {
                            spawn!(session);
                        }

                        // A connection over the server's limits is closed (dropped here) and
                        // logged: telling the kernel of each would let it queue without bound.
                        Err(err)
                            if matches!(
                                err.code,
                                ErrorCode::ProvisionalPerIpAtCap | ErrorCode::ProvisionalTotalAtCap
                            ) =>
                        {
                            log::warn!(target: "citadel", "Closing a connection from {peer_addr:?}: {err}");
                        }

                        Err(err) => {
                            to_kernel.unbounded_send(NodeResult::InternalServerError(
                                InternalServerError {
                                    ticket_opt: None,
                                    cid_opt: None,
                                    message: format!(
                                        "HDP Server dropping connection to {peer_addr:?}. Reason: {err}"
                                    ),
                                },
                            ))?;
                        }
                    }
                }

                Some(Err(err)) => {
                    const WSACCEPT_ERROR: i32 = 10093;
                    if err.raw_os_error().unwrap_or(-1) != WSACCEPT_ERROR {
                        log::error!(target: "citadel", "Error accepting stream: {err}");
                    }
                }

                None => {
                    log::error!(target: "citadel", "Primary session listener returned None");
                    return Err(error!(ErrorCode::KernelPrimaryListenerDied));
                }
            }
        }
    }
}
