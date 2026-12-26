//! The object requests: a file sent, and a virtual file pulled or deleted.

use super::outbound_shared::{send_error, OutboundContext};
use super::*;

impl<R: Ratchet, T: PlatformOps> OutboundContext<'_, R, T> {
    pub(super) fn send_object(
        self,
        request: SendObject,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) -> Result<(), NetworkError> {
        let OutboundContext {
            session_manager,
            to_kernel_tx,
            ..
        } = self;
        let SendObject {
            source: path,
            chunk_size,
            session_cid,
            v_conn_type: virtual_target,
            transfer_type,
        } = request;
        // The receiver refuses an object whose connection names another account than its sender.
        let sent = if virtual_target.get_session_cid() == session_cid {
            session_manager.process_outbound_file(
                ticket_id,
                chunk_size,
                path,
                session_cid,
                virtual_target,
                SecurityLevel::Standard,
                transfer_type,
            )
        } else {
            Err(NetworkError::msg(format!(
                "Account {session_cid} cannot send an object over a connection of account {}",
                virtual_target.get_session_cid()
            )))
        };
        if let Err(err) = sent {
            send_error(to_kernel_tx, ticket_id, request_cid, err)?;
        }
        Ok(())
    }

    pub(super) fn pull_object(
        self,
        request: PullObject,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) -> Result<(), NetworkError> {
        let OutboundContext {
            session_manager,
            to_kernel_tx,
            ..
        } = self;
        let PullObject {
            v_conn,
            virtual_dir,
            delete_on_pull,
            transfer_security_level,
        } = request;
        if let Err(err) = session_manager.revfs_pull(
            ticket_id,
            v_conn.get_session_cid(),
            v_conn,
            virtual_dir,
            delete_on_pull,
            transfer_security_level,
        ) {
            send_error(to_kernel_tx, ticket_id, request_cid, err)?;
        }
        Ok(())
    }

    pub(super) fn delete_object(
        self,
        request: DeleteObject,
        ticket_id: Ticket,
        request_cid: Option<u64>,
    ) -> Result<(), NetworkError> {
        let OutboundContext {
            session_manager,
            to_kernel_tx,
            ..
        } = self;
        let DeleteObject {
            v_conn,
            virtual_dir,
            security_level,
        } = request;
        if let Err(err) = session_manager.revfs_delete(
            ticket_id,
            v_conn.get_session_cid(),
            v_conn,
            virtual_dir,
            security_level,
        ) {
            send_error(to_kernel_tx, ticket_id, request_cid, err)?;
        }
        Ok(())
    }
}
