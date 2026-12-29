//! The outbound request handler: every request the node's remote sends, answered in order.

use super::outbound_shared::{send_error, OutboundContext};
use super::*;

impl<R: Ratchet, T: PlatformOps> CitadelNode<R, T> {
    pub(super) async fn outbound_kernel_request_handler(
        this: CitadelNode<R, T>,
        to_kernel_tx: UnboundedSender<NodeResult<R>>,
        mut outbound_send_request_rx: BoundedReceiver<(NodeRequest, Ticket)>,
    ) -> Result<(), NetworkError> {
        let (
            local_node_type,
            session_manager,
            listener_underlying_proto,
            local_nat_type,
            default_client_config,
        ) = {
            let read = inner!(this);
            let local_node_type = read.local_node_type;
            let listener_underlying_proto = read.underlying_proto.clone();

            // We need only the underlying [HdpSessionManager]
            let session_manager = read.session_manager.clone();
            let local_nat_type = read.nat_type.clone();
            let default_client_config = read.client_config.clone();
            // Drop the read handle; we are done with it
            //std::mem::drop(read);
            (
                local_node_type,
                session_manager,
                listener_underlying_proto,
                local_nat_type,
                default_client_config,
            )
        };
        let in_flight_connects =
            InFlightConnects::new(session_manager.link_mode().managed().is_some());

        let ctx = OutboundContext {
            local_node_type,
            session_manager: &session_manager,
            listener_underlying_proto: &listener_underlying_proto,
            local_nat_type: &local_nat_type,
            default_client_config: &default_client_config,
            to_kernel_tx: &to_kernel_tx,
            in_flight_connects: &in_flight_connects,
        };

        while let Some((outbound_request, ticket_id)) = outbound_send_request_rx.recv().await {
            // Read before the match destructures the request: this is the CID
            // the caller's callback listener was registered under, and every
            // rejection below has to carry it. See `send_error`.
            let request_cid = outbound_request.session_cid();
            if let Some(cid) = request_cid {
                if cid == 0 {
                    send_error(
                        &to_kernel_tx,
                        ticket_id,
                        request_cid,
                        error!(
                            ErrorCode::KernelZeroCidRequest,
                            format!("{outbound_request:?}")
                        ),
                    )?;
                    continue;
                }
            }
            match outbound_request {
                NodeRequest::GroupBroadcastCommand(GroupBroadcastCommand {
                    session_cid,
                    command: cmd,
                }) => {
                    if let Err(err) = session_manager.process_outbound_broadcast_command(
                        ticket_id,
                        session_cid,
                        cmd,
                    ) {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                NodeRequest::RegisterToHypernode(request) => {
                    ctx.register(request, ticket_id, request_cid)
                }

                request @ (NodeRequest::RecoverAccount(_) | NodeRequest::EnrolDevice(_)) => {
                    ctx.new_device(request, ticket_id, request_cid)
                }

                NodeRequest::ConnectToHypernode(request) => {
                    ctx.connect(request, ticket_id, request_cid)
                }

                NodeRequest::DisconnectFromHypernode(DisconnectFromHypernode { session_cid }) => {
                    if let Err(err) = session_manager.initiate_disconnect(session_cid, ticket_id) {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                NodeRequest::ReKey(ReKey {
                    v_conn_type: virtual_target,
                }) => {
                    if let Err(err) = session_manager
                        .initiate_update_entropy_bank_subroutine(virtual_target, ticket_id)
                    {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                NodeRequest::DeregisterFromHypernode(DeregisterFromHypernode {
                    session_cid,
                    v_conn_type: virtual_connection_type,
                }) => {
                    if let Err(err) = session_manager.initiate_deregistration_subroutine(
                        session_cid,
                        virtual_connection_type,
                        ticket_id,
                    ) {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                // TODO: Update this to include security levels (FCM conflicts though)
                NodeRequest::PeerCommand(PeerCommand {
                    session_cid,
                    command: peer_command,
                }) => {
                    if let Err(err) = session_manager
                        .dispatch_peer_command(
                            session_cid,
                            ticket_id,
                            peer_command,
                            SecurityLevel::Standard,
                        )
                        .await
                    {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                NodeRequest::SendObject(request) => {
                    ctx.send_object(request, ticket_id, request_cid)?
                }

                NodeRequest::PullObject(request) => {
                    ctx.pull_object(request, ticket_id, request_cid)?
                }

                NodeRequest::DeleteObject(request) => {
                    ctx.delete_object(request, ticket_id, request_cid)?
                }

                NodeRequest::SetPeerTurnConfig(crate::proto::node_request::SetPeerTurnConfig {
                    session_cid,
                    peer_cid,
                    config,
                }) => {
                    if let Err(err) =
                        session_manager.set_peer_turn_config(session_cid, peer_cid, config)
                    {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                NodeRequest::SetVolunteerRelay(crate::proto::node_request::SetVolunteerRelay {
                    session_cid,
                    settings,
                    trusted_node,
                }) => {
                    if let Err(err) =
                        session_manager.set_volunteer_relay(session_cid, settings, trusted_node)
                    {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                NodeRequest::SetPeerConnectIntent(
                    crate::proto::node_request::SetPeerConnectIntent {
                        session_cid,
                        peer_cid,
                        traffic,
                    },
                ) => {
                    if let Err(err) =
                        session_manager.set_peer_connect_intent(session_cid, peer_cid, traffic)
                    {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                NodeRequest::ProbeServer(request) => ctx.probe_server(request, ticket_id),

                NodeRequest::AbandonSession(request) => {
                    ctx.abandon_session(request, ticket_id, request_cid)?
                }

                NodeRequest::RepathSession(request) => {
                    ctx.repath_session(request, ticket_id, request_cid)?
                }

                NodeRequest::WakeHeal(request) => session_manager.wake_heal(request.session_cid),

                NodeRequest::MigrateSession(request) => {
                    ctx.migrate_session(request, ticket_id, request_cid)?
                }

                NodeRequest::AbortLink(request) => ctx.abort_link(request),

                #[cfg(not(target_family = "wasm"))]
                NodeRequest::AttachDatagramPair(request) => {
                    if let Err(err) = session_manager.attach_datagram_pair(request, ticket_id) {
                        send_error(&to_kernel_tx, ticket_id, request_cid, err)?;
                    }
                }

                NodeRequest::GetActiveSessions => {
                    ctx.get_active_sessions(ticket_id, request_cid)?
                }

                NodeRequest::Shutdown => {
                    break;
                }
            }
        }

        Ok(())
    }
}
