use crate::kernel::conversations::kv::HostKv;
use crate::kernel::files::AgentFiles;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::{spawn_tick_updater, CitadelWorkspaceService};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    FileTransferStatusNotification, InternalServiceRequest, InternalServiceResponse, ObjectId,
};
use citadel_sdk::prelude::Ratchet;
use std::sync::Arc;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    // TODO: Factor-in download location?
    let InternalServiceRequest::RespondFileTransfer {
        cid,
        peer_cid,
        object_id,
        accept,
        download_location: _,
        request_id,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };
    let files = this.files();
    if accept {
        // Before the first byte, and leaving the offer open: it can be accepted once there is room.
        if let Err(message) = room_to_accept(this, &files, cid, peer_cid, object_id).await {
            let response = InternalServiceResponse::FileTransferStatusNotification(
                FileTransferStatusNotification {
                    cid,
                    object_id,
                    success: false,
                    response: accept,
                    message: Some(message),
                    request_id: Some(request_id),
                },
            );
            return Some(HandledRequestResult { response, uuid });
        }
    }
    let mut server_connection_map = this.server_connection_map.write();

    let response = if let Some(connection) = server_connection_map.get_mut(&cid) {
        if let Some(mut handler) = connection.take_file_transfer_handle(peer_cid, object_id) {
            if let Some(mut owned_handler) = handler.take() {
                let result = if accept {
                    let accept_result = owned_handler.accept();
                    // The saved file is this session's to read into the page,
                    // which is how a click on it downloads the original.
                    let on_received = files.ok().map(|files| {
                        crate::kernel::received_reads::on_received(
                            this.server_connection_map.clone(),
                            files,
                            Arc::new(HostKv::account(this.host_io(), cid)),
                            cid,
                            peer_cid,
                            object_id,
                        )
                    });
                    spawn_tick_updater(
                        owned_handler,
                        cid,
                        Some(peer_cid),
                        &mut server_connection_map,
                        this.tx_to_localhost_clients.clone(),
                        Some(request_id),
                        crate::kernel::tick_updater::StreamHooks {
                            on_pulled: on_received,
                            on_end: None,
                            on_complete: None,
                        },
                    );

                    accept_result
                } else {
                    owned_handler.decline()
                };
                match result {
                    Ok(_) => InternalServiceResponse::FileTransferStatusNotification(
                        FileTransferStatusNotification {
                            cid,
                            object_id,
                            success: true,
                            response: accept,
                            message: None,
                            request_id: Some(request_id),
                        },
                    ),

                    Err(err) => InternalServiceResponse::FileTransferStatusNotification(
                        FileTransferStatusNotification {
                            cid,
                            object_id,
                            success: false,
                            response: accept,
                            message: Option::from(err.into_string()),
                            request_id: Some(request_id),
                        },
                    ),
                }
            } else {
                InternalServiceResponse::FileTransferStatusNotification(
                    FileTransferStatusNotification {
                        cid,
                        object_id,
                        success: false,
                        response: accept,
                        message: Some("File transfer handlernot found".to_string()),
                        request_id: Some(request_id),
                    },
                )
            }
        } else {
            InternalServiceResponse::FileTransferStatusNotification(
                FileTransferStatusNotification {
                    cid,
                    object_id,
                    success: false,
                    response: accept,
                    message: Some("File transfer not found".to_string()),
                    request_id: Some(request_id),
                },
            )
        }
    } else {
        InternalServiceResponse::FileTransferStatusNotification(FileTransferStatusNotification {
            cid,
            object_id,
            success: false,
            response: accept,
            message: Some("Connection not found".to_string()),
            request_id: Some(request_id),
        })
    };

    Some(HandledRequestResult { response, uuid })
}

/// Refuses an offer this agent has no room for. One that is gone is left to the answer below.
async fn room_to_accept<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    files: &Result<Arc<dyn AgentFiles>, String>,
    cid: u64,
    peer_cid: u64,
    object_id: ObjectId,
) -> Result<(), String> {
    let offered = this
        .server_connection_map
        .read()
        .get(&cid)
        .and_then(|conn| conn.offered_bytes(peer_cid, object_id));
    match (offered, files) {
        (None, _) => Ok(()),
        (Some(_), Err(keeps_none)) => Err(keeps_none.clone()),
        (Some(bytes), Ok(files)) => files.room_for(bytes).await,
    }
}
