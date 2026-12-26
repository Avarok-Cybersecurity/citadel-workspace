//! The requests about a session already running: probed, abandoned, repathed, its connect
//! aborted, or the running sessions listed.

use super::outbound_shared::{send_error, OutboundContext};
use super::*;

impl<R: Ratchet, T: PlatformOps> OutboundContext<'_, R, T> {
    pub(super) fn probe_server(
        self,
        request: crate::proto::node_request::ProbeServer,
        ticket_id: Ticket,
    ) {
        let OutboundContext {
            session_manager, ..
        } = self;
        let crate::proto::node_request::ProbeServer {
            session_cid,
            timeout,
        } = request;
        session_manager.probe_server(session_cid, ticket_id, timeout);
    }

    pub(super) fn abandon_session(
        self,
        request: crate::proto::node_request::AbandonSession,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) -> Result<(), NetworkError> {
        let OutboundContext {
            session_manager,
            to_kernel_tx,
            ..
        } = self;
        let crate::proto::node_request::AbandonSession { session_cid } = request;
        match session_manager.abandon_session(session_cid) {
            Ok(dropped) => {
                let to_kernel_tx = to_kernel_tx.clone();
                spawn!(async move {
                    dropped.await;
                    let done = NodeResult::Disconnect(crate::proto::node_result::Disconnect {
                        ticket: ticket_id,
                        cid_opt: Some(session_cid),
                        success: true,
                        conn_type: Some(citadel_types::proto::ClientConnectionType::Server {
                            session_cid,
                        }),
                        message: "Abandoned locally".to_string(),
                        disconnect_token: None,
                        reason: Some(citadel_link::CloseReason::Local(
                            citadel_link::ShutdownReason::Abandon,
                        )),
                    });
                    if to_kernel_tx.unbounded_send(done).is_err() {
                        log::warn!(target: "citadel", "Kernel gone before abandon_session({session_cid}) could be answered");
                    }
                });
            }
            Err(err) => send_error(to_kernel_tx, ticket_id, request_cid, err)?,
        }
        Ok(())
    }

    pub(super) fn repath_session(
        self,
        request: crate::proto::node_request::RepathSession,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) -> Result<(), NetworkError> {
        let OutboundContext {
            session_manager,
            to_kernel_tx,
            ..
        } = self;
        let crate::proto::node_request::RepathSession { session_cid } = request;
        match session_manager.repath_session(session_cid) {
            Ok(healing) => {
                let result = crate::proto::session_repath::RepathResult {
                    ticket: ticket_id,
                    session_cid,
                    healing,
                };
                if to_kernel_tx
                    .unbounded_send(NodeResult::Repath(result))
                    .is_err()
                {
                    log::warn!(target: "citadel", "Kernel gone before repath_session({session_cid}) could be answered");
                }
            }
            Err(err) => send_error(to_kernel_tx, ticket_id, request_cid, err)?,
        }
        Ok(())
    }

    pub(super) fn migrate_session(
        self,
        request: crate::proto::node_request::MigrateSession,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) -> Result<(), NetworkError> {
        let OutboundContext {
            session_manager,
            to_kernel_tx,
            ..
        } = self;
        let crate::proto::node_request::MigrateSession { session_cid, to } = request;
        if let Err(err) = session_manager.migrate_session(session_cid, to, ticket_id) {
            send_error(to_kernel_tx, ticket_id, request_cid, err)?;
        }
        Ok(())
    }

    pub(super) fn abort_link(self, request: crate::proto::node_request::AbortLink) {
        let OutboundContext {
            session_manager,
            in_flight_connects,
            ..
        } = self;
        let crate::proto::node_request::AbortLink { ticket } = request;
        if !in_flight_connects.is_managed() {
            log::debug!(target: "citadel", "A legacy node does not abort connects; {ticket} runs on");
        } else {
            // The claim and the provisional entry go first, so the request read
            // after this one is admitted whatever stage the aborted task is in.
            let freed = session_manager.abort_connect(ticket);
            let signalled = in_flight_connects.abort(ticket);
            if !(freed || signalled) {
                log::debug!(target: "citadel", "AbortLink for {ticket}: no connect of it is in flight");
            }
        }
    }

    pub(super) fn get_active_sessions(
        self,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) -> Result<(), NetworkError> {
        let OutboundContext {
            session_manager,
            local_nat_type,
            to_kernel_tx,
            ..
        } = self;
        if let Err(err) = to_kernel_tx.unbounded_send(NodeResult::SessionList(SessionList {
            ticket: ticket_id,
            sessions: ActiveSessions {
                sessions: session_manager.get_active_sessions(),
                local_nat_type: local_nat_type.clone(),
            },
        })) {
            send_error(
                to_kernel_tx,
                ticket_id,
                request_cid,
                NetworkError::generic(err.to_string()),
            )?;
        }
        Ok(())
    }
}
