use crate::kernel::pulled_reads::PulledKey;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::revfs_correlation::{PendingPull, PullUse};
use crate::kernel::revfs_seed::{self, index::Location};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    DownloadFileFailure, DownloadFileSuccess, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::logging::{error, warn};
use citadel_sdk::prelude::{
    NetworkError, NodeRequest, PullObject, Ratchet, TargetLockedRemote, VirtualTargetType,
};
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::DownloadFile {
        virtual_directory,
        security_level,
        delete_on_pull,
        cid,
        peer_cid,
        request_id,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };
    let remote = this.remote();
    let security_level = security_level.unwrap_or_default();

    // The scope key the responses/object_transfer_handle.rs side derives from
    // the Receiver handle: the peer's cid for P2P pulls, and 0 for c2s pulls
    // (a c2s handle carries source = C2S_IDENTITY_CID = 0).
    let correlation_scope = peer_cid.unwrap_or(crate::kernel::revfs_correlation::SERVER_SCOPE);

    // Extract what we need from the lock, then drop it before any await.
    // Write (not read) lock: on success we also register the browser's
    // request_id so the pull's tick stream can be stamped with it — the SDK's
    // PullObject has no request-id field to thread it through, and without
    // this the ticks fall back to the TCP-connection uuid, which the browser's
    // correlation never matches: the file lands on disk and the browser still
    // reports the download as failed after its 30s timeout.
    // How the pull names its file, kept so the saved output can be read back
    // by that name (ReadPulledFileChunk, kernel/pulled_reads.rs).
    let refuse = |message: String| {
        let response = InternalServiceResponse::DownloadFileFailure(DownloadFileFailure {
            cid,
            message,
            request_id: Some(request_id),
        });
        Some(HandledRequestResult { response, uuid })
    };
    // A pull reads under the account's key until it ends, so it holds it; refused while the
    // account is re-keyed, and for an object that still waits for one (kernel/revfs_seed).
    let token = match revfs_seed::begin_use(this.revfs_vault.get(), cid) {
        Ok(token) => token,
        Err(message) => return refuse(message),
    };
    let location = peer_cid.map_or(Location::Server, Location::Peer);
    let path = virtual_directory.to_string_lossy().into_owned();
    let current = this
        .server_connection_map
        .read()
        .get(&cid)
        .map(|conn| conn.revfs_key.clone());
    if let Some(current) = current {
        match revfs_seed::awaits_rekey(remote, cid, location, &path, &current).await {
            Ok(false) => {}
            Ok(true) => {
                drop(token);
                revfs_seed::resume(this, cid);
                return refuse(revfs_seed::AWAITS_REKEY.to_string());
            }
            Err(err) => return refuse(err),
        }
    }
    let pending = PendingPull {
        request_id,
        file: PulledKey {
            peer_cid,
            virtual_directory: virtual_directory.clone(),
            transfer: None,
        },
        revfs: PullUse {
            token,
            taken: delete_on_pull.then_some((location, path)),
        },
    };
    let pull_request: Result<NodeRequest, NetworkError> = {
        let mut lock = this.server_connection_map.write();
        match lock.get_mut(&cid) {
            Some(conn) => {
                if let Some(peer_cid) = peer_cid {
                    if conn.peers.contains_key(&peer_cid) {
                        // Construct the VirtualTargetType directly from the
                        // CID pair rather than dereferencing
                        // `peer_conn.remote` (which is `None` on the
                        // acceptor side, blocking acceptor-side downloads
                        // — same bug as the upload.rs fix in this PR, and
                        // matching the pattern already used by the sibling
                        // `delete_virtual_file.rs:36`). This makes
                        // download symmetric: both initiator and acceptor
                        // can pull files from the peer once the P2P
                        // channel is established.
                        conn.revfs_correlations
                            .register_pull(correlation_scope, pending);
                        Ok(NodeRequest::PullObject(PullObject {
                            v_conn: VirtualTargetType::LocalGroupPeer {
                                session_cid: cid,
                                peer_cid,
                            },
                            virtual_dir: virtual_directory,
                            delete_on_pull,
                            transfer_security_level: security_level,
                        }))
                    } else {
                        Err(NetworkError::msg("Peer Connection Not Found"))
                    }
                } else {
                    conn.revfs_correlations
                        .register_pull(correlation_scope, pending);
                    Ok(NodeRequest::PullObject(PullObject {
                        v_conn: *conn.client_server_remote.user(),
                        virtual_dir: virtual_directory,
                        delete_on_pull,
                        transfer_security_level: security_level,
                    }))
                }
            }
            None => {
                error!(target: "citadel","download: server connection not found");
                Err(NetworkError::msg("download: Server Connection Not Found"))
            }
        }
    }; // Lock dropped here - BEFORE any await

    let response = match pull_request {
        Ok(request) => match remote.send_callback_subscription(request).await {
            Ok(mut subscription) => {
                // A plain `send` left the SDK's refusal of this pull (e.g. an
                // in-memory backend: "Both nodes must use a filesystem backend")
                // with no listener: it fell into the kernel's catch-all, the
                // client had already been told the pull was under way, and the
                // correlation registered above stayed queued -- to claim the
                // NEXT pull's ticks. Same shape as SendFile (upload.rs).
                let _ = crate::kernel::send_response_to_tcp_client(
                    &this.tx_to_localhost_clients,
                    InternalServiceResponse::DownloadFileSuccess(DownloadFileSuccess {
                        cid,
                        request_id: Some(request_id),
                    }),
                    uuid,
                );
                let this = this.clone();
                crate::telemetry::span::spawn_in_current_span(async move {
                    use futures::StreamExt;
                    let first =
                        citadel_io::time::timeout(super::FIRST_EVENT_TIMEOUT, subscription.next())
                            .await;
                    let Ok(first) = first else {
                        warn!(target: "citadel", "download: no event from the transfer within {:?}; no longer waiting for it", super::FIRST_EVENT_TIMEOUT);
                        return;
                    };
                    if let Some(evt) = first {
                        match super::refusal(&evt) {
                            Some(message) => {
                                if let Some(conn) = this.server_connection_map.write().get_mut(&cid)
                                {
                                    conn.revfs_correlations
                                        .cancel_pull(correlation_scope, request_id);
                                }
                                let _ = crate::kernel::send_response_to_tcp_client(
                                    &this.tx_to_localhost_clients,
                                    InternalServiceResponse::DownloadFileFailure(
                                        DownloadFileFailure {
                                            cid,
                                            message,
                                            request_id: Some(request_id),
                                        },
                                    ),
                                    uuid,
                                );
                            }
                            None => {
                                let _ =
                                    crate::kernel::responses::handle_node_result(&this, evt).await;
                            }
                        }
                    }
                });
                return None;
            }
            Err(err) => {
                // The pull never went out, so its correlation entry must not
                // sit in the FIFO and claim the NEXT pull's tick stream.
                if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
                    conn.revfs_correlations
                        .cancel_pull(correlation_scope, request_id);
                }
                InternalServiceResponse::DownloadFileFailure(DownloadFileFailure {
                    cid,
                    message: err.into_string(),
                    request_id: Some(request_id),
                })
            }
        },
        Err(err) => InternalServiceResponse::DownloadFileFailure(DownloadFileFailure {
            cid,
            message: err.into_string(),
            request_id: Some(request_id),
        }),
    };

    Some(HandledRequestResult { response, uuid })
}
