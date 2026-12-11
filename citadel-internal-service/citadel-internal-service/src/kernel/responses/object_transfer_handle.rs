use crate::kernel::tick_updater::StreamHooks;
use crate::kernel::{spawn_tick_updater, CitadelWorkspaceService};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{FileTransferRequestNotification, InternalServiceResponse};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{
    NetworkError, ObjectTransferHandle, ObjectTransferOrientation, Ratchet, TransferType,
};
use parking_lot::RwLock;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::mpsc::UnboundedSender;
use uuid::Uuid;

/// Sends `response` to every one of `targets` (the session's attached
/// connections) and reports whether at least one live client got it.
///
/// This exists alongside `send_response_to_tcp_client` because that helper
/// deliberately treats a missing uuid as Ok(()) (a dropped response must not
/// crash the service). For a transfer OFFER that answer is not enough: the
/// caller inserted a handler-map entry that only the notified client can ever
/// remove, so "the client is gone" must be distinguishable from "delivered" —
/// otherwise the entry is pinned for the life of the session.
pub(crate) fn deliver_offer_to_localhost_client(
    clients: &Arc<RwLock<HashMap<Uuid, UnboundedSender<InternalServiceResponse>>>>,
    response: InternalServiceResponse,
    targets: &[Uuid],
) -> bool {
    !crate::kernel::session_route::deliver(clients, targets, response).is_empty()
}

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    object_transfer_handle: ObjectTransferHandle,
) -> Result<(), NetworkError> {
    let ticket = object_transfer_handle.ticket;
    let metadata = object_transfer_handle.handle.metadata.clone();
    let object_id = metadata.object_id;
    let implicated_cid = object_transfer_handle.session_cid;
    let peer_cid = if object_transfer_handle.handle.receiver != implicated_cid {
        object_transfer_handle.handle.receiver
    } else {
        object_transfer_handle.handle.source
    };
    let object_transfer_handler = object_transfer_handle.handle;

    citadel_sdk::logging::info!(target: "citadel", "Orientation: {:?}", object_transfer_handler.orientation);
    citadel_sdk::logging::info!(target: "citadel", "ObjectTransferHandle has implicated_cid: {implicated_cid:?} and peer_cid {peer_cid:?}");

    // When we receive a handle, there are two possibilities:
    // A: We are the sender of the file transfer, in which case we can assume the adjacent node
    // already accepted the file transfer request, and therefore we can spawn a task to forward
    // the ticks immediately
    //
    // B: We are the receiver of the file transfer. We need to wait for the TCP client to accept
    // the request, thus, we need to store it. UNLESS, this is an revfs pull, in which case we
    // allow the transfer to proceed immediately since the protocol auto accepts these requests
    if let ObjectTransferOrientation::Receiver { is_revfs_pull } =
        object_transfer_handler.orientation
    {
        info!(target: "citadel", "Receiver Obtained ObjectTransferHandler");
        // Asked before the map is locked; only storage is taken without asking the person.
        let room = match (is_revfs_pull, &metadata.transfer_type, this.files()) {
            (false, TransferType::RemoteEncryptedVirtualFilesystem { .. }, files) => match files {
                Ok(files) => files.room_for(metadata.plaintext_length as u64).await,
                Err(keeps_none) => Err(keeps_none),
            },
            _ => Ok(()),
        };

        let mut server_connection_map = this.server_connection_map.write();
        if let Some(connection) = server_connection_map.get_mut(&implicated_cid) {
            // Resolve the session's CURRENT TCP connection live from the map
            // (NOT a stale/captured handler value). This is read under the
            // write lock right before delivery and reflects any ClaimSession
            // that re-pointed the session — the same pattern peer_channel_
            // created.rs uses for its one-shot PeerConnectSuccess delivery.
            let attached = connection.subscribers.members();

            if is_revfs_pull {
                // Reclaim the browser's DownloadFile request_id (registered in
                // requests/file/download.rs — PullObject cannot carry it). The
                // browser correlates ticks by that id; with `None` here the
                // ticks fell back to the TCP-connection uuid, matched nothing,
                // and every completed download was reported as a 30s-timeout
                // failure. `peer_cid` is the same scope key download.rs
                // registered under: the peer's cid for P2P, 0 for c2s
                // (handle.source == C2S_IDENTITY_CID).
                let pending = connection.revfs_correlations.take_pull(peer_cid);
                let request_id = pending.as_ref().map(|pull| pull.request_id);
                let (pulled_file, revfs_use) = match pending {
                    Some(pull) => (Some(pull.file), pull.revfs),
                    None => (None, Default::default()),
                };
                let on_complete =
                    crate::kernel::revfs_seed::hooks::on_pulled(this, implicated_cid, revfs_use);
                // The file the pull writes is this session's to send on
                // (kernel/pulled_files.rs): how an owner shares a file from
                // peer storage with the peer who holds it. And to read into
                // the page, by the name it was pulled with (kernel/pulled_reads.rs).
                let connections = this.server_connection_map.clone();
                let pick_key = request_id.unwrap_or_else(Uuid::new_v4);
                let files = this.files();
                let on_pulled: crate::kernel::pulled_files::PulledFileHook =
                    Box::new(move |info| {
                        Box::pin(async move {
                            let now = info.picked_at;
                            // What the file is at completion: the folder is shared
                            // between sessions, the file must not be.
                            if let (Some(file), Ok(files)) = (pulled_file, files) {
                                if let Some(identity) = files.identify(&info.file_path).await {
                                    crate::kernel::received_reads::record_saved(
                                        &connections,
                                        implicated_cid,
                                        file,
                                        crate::kernel::pulled_reads::Recorded {
                                            saved: info.file_path.clone(),
                                            identity,
                                            transfer: None,
                                        },
                                        crate::kernel::pulled_reads::Retention::PullWindow,
                                        now,
                                    );
                                }
                            }
                            if let Some(conn) = connections.write().get_mut(&implicated_cid) {
                                let picked = &mut conn.picked_files;
                                crate::kernel::picked_files::store(picked, pick_key, info, now);
                            }
                        })
                    });
                spawn_tick_updater(
                    object_transfer_handler,
                    implicated_cid,
                    Some(peer_cid),
                    &mut server_connection_map,
                    this.tx_to_localhost_clients.clone(),
                    request_id,
                    StreamHooks {
                        on_pulled: Some(on_pulled),
                        on_end: None,
                        on_complete,
                    },
                );
            } else if matches!(
                metadata.transfer_type,
                TransferType::RemoteEncryptedVirtualFilesystem { .. }
            ) {
                // A REVFS *push* from a peer: accept it here, without asking
                // the browser. REVFS storage writes are an internal protocol
                // mechanism — the uploader's page has already recorded the
                // file and synced the tree op — not a user-facing transfer
                // offer. Nothing in the UI answers the accept prompt for
                // them, so pending this like a standard transfer meant no
                // bytes were EVER streamed: both trees listed a downloadable
                // file that existed nowhere, and the uploader's Sender
                // handle (whose TransferComplete the browser now awaits)
                // never arrived, because the receiver only acks the file
                // header after acceptance. The server kernel auto-accepts
                // for exactly the same reason; this mirrors it for the
                // peer-hosted scope.
                let mut handler = object_transfer_handler;
                let answered = match room {
                    Ok(()) => handler.accept(),
                    Err(no_room) => {
                        warn!(target: "citadel", "Declined an inbound REVFS push from peer {peer_cid} for cid {implicated_cid}: {no_room}");
                        // The owner is told it was not stored, rather than left waiting.
                        let _told = handler.decline();
                        return Ok(());
                    }
                };
                match answered {
                    Ok(()) => {
                        info!(target: "citadel", "Auto-accepted inbound REVFS push from peer {peer_cid} for cid {implicated_cid}");
                        // Drain the status stream so reception completes. The
                        // receiving browser issued no request, so the ticks name
                        // none: this is storage, not a transfer it can follow.
                        spawn_tick_updater(
                            handler,
                            implicated_cid,
                            Some(peer_cid),
                            &mut server_connection_map,
                            this.tx_to_localhost_clients.clone(),
                            None,
                            StreamHooks::default(),
                        );
                    }
                    Err(err) => {
                        warn!(target: "citadel", "[ObjectTransferHandle] Failed to auto-accept REVFS push from peer {peer_cid} for cid {implicated_cid}: {err:?}");
                    }
                }
            } else {
                // Send an update to the TCP client that way they can choose to accept or reject the transfer
                let response = InternalServiceResponse::FileTransferRequestNotification(
                    FileTransferRequestNotification {
                        cid: implicated_cid,
                        peer_cid,
                        metadata,
                        request_id: None,
                    },
                );

                // This insert is what makes the offer answerable at all — and
                // the only paths that remove it are: (1) the user answering it
                // (requests/file/respond_file_transfer.rs takes the handle),
                // (2) the reclaim-and-decline below when the offer
                // notification cannot be delivered, and (3) session teardown
                // (disconnect/deregister), which drops the Connection and its
                // handler maps with it. Still NOT removed: an offer that WAS
                // delivered to a live client that then never answers — that
                // is an open offer by design, and it lives until (1) or (3).
                connection.add_object_transfer_handler(
                    peer_cid,
                    object_id,
                    Some(object_transfer_handler),
                );

                drop(server_connection_map);

                // Deliver to the TCP connection currently associated with this
                // session. A previous version broadcast to every live TCP
                // entry as a workaround for stale-UUID delivery during
                // ClaimSession races, but that leaked file metadata to any
                // other session multiplexed through the same internal
                // service (one IS process can host sessions for multiple
                // distinct users). The single-TCP-per-browser architecture
                // invariant means the session's attached connections are the
                // sole authoritative targets: every window of this account.
                //
                // Delivery has to be CHECKED here, not fire-and-forget:
                // `send_response_to_tcp_client` maps "uuid not in the live
                // map" to Ok(()) so ordinary response paths don't crash the
                // service, but for a pending transfer offer that contract hid
                // the abandon path — a notification dropped on the floor left
                // an entry the user could never answer (they never saw the
                // offer), pinned for the life of a session that deliberately
                // survives TCP drops. When delivery fails, reclaim the entry
                // and decline the transfer so the remote sender gets a
                // rejection instead of waiting forever.
                this.notice_for(&response);
                let clients = &this.tx_to_localhost_clients;
                if !deliver_offer_to_localhost_client(clients, response, &attached) {
                    warn!(target: "citadel", "[ObjectTransferHandle] FileTransferRequestNotification for cid={implicated_cid}, peer_cid={peer_cid}, object_id={object_id:?} was undeliverable (no attached localhost connection among {attached:?} is live) - reclaiming and declining the pending offer");
                    let reclaimed = this
                        .server_connection_map
                        .write()
                        .get_mut(&implicated_cid)
                        .and_then(|conn| conn.take_file_transfer_handle(peer_cid, object_id))
                        .flatten();
                    if let Some(mut handler) = reclaimed {
                        if let Err(err) = handler.decline() {
                            warn!(target: "citadel", "[ObjectTransferHandle] Failed to decline undeliverable transfer offer from peer {peer_cid} for cid {implicated_cid}: {err:?}");
                        }
                    }
                }
            }
        }
    } else {
        // Sender - Must spawn a task to relay status updates to TCP client. When receiving this handle,
        // we know the opposite node agreed to the connection thus we can spawn
        let mut server_connection_map = this.server_connection_map.write();
        info!(target: "citadel", "Sender Obtained ObjectTransferHandler");
        // The SendFile this handle answers, joined by the request's ticket
        // (kernel/send_correlation.rs). None when this node did not ask for the
        // transfer -- it is answering a peer's RE-VFS pull -- and then the ticks
        // name no request, rather than one the browser could mistake for its own.
        let send = server_connection_map
            .get_mut(&implicated_cid)
            .and_then(|conn| conn.send_correlations.take(ticket.0));
        let request_id = send.as_ref().map(|send| send.request_id);
        let (payload_dir, store) = match send {
            Some(send) => (send.payload_dir, send.revfs_store),
            None => (None, None),
        };
        let on_complete = crate::kernel::revfs_seed::hooks::on_stored(this, implicated_cid, store);
        // The SDK has the payload open; once the stream ends it is done with it.
        let on_end = payload_dir.map(|dir| {
            let this = this.clone();
            Box::new(move || {
                crate::kernel::requests::file::browser_payload::remove_request_dir_soon(&this, dir)
            }) as Box<dyn FnOnce() + Send>
        });
        spawn_tick_updater(
            object_transfer_handler,
            implicated_cid,
            Some(peer_cid),
            &mut server_connection_map,
            this.tx_to_localhost_clients.clone(),
            request_id,
            StreamHooks {
                on_pulled: None,
                on_end,
                on_complete,
            },
        );
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::deliver_offer_to_localhost_client;
    use citadel_internal_service_types::{GroupMessageFailure, InternalServiceResponse};
    use parking_lot::RwLock;
    use std::collections::HashMap;
    use std::sync::Arc;
    use uuid::Uuid;

    // Any variant works here; the helper never inspects the payload. This is
    // simply the cheapest one to construct.
    fn arbitrary_response() -> InternalServiceResponse {
        InternalServiceResponse::GroupMessageFailure(GroupMessageFailure {
            cid: 0,
            message: "test payload".to_string(),
            request_id: None,
        })
    }

    #[test]
    fn absent_client_is_reported_undeliverable() {
        // The M4 defect: a uuid missing from the live map was treated as a
        // successful delivery (Ok(())), so the pending-offer entry inserted
        // just before was never reclaimed. The helper must report failure.
        let clients = Arc::new(RwLock::new(HashMap::new()));
        assert!(
            !deliver_offer_to_localhost_client(&clients, arbitrary_response(), &[Uuid::new_v4()]),
            "a transfer offer aimed at a localhost connection that no longer exists must \
             be reported undeliverable so the caller reclaims the pending-offer entry"
        );
    }

    #[test]
    fn closed_client_channel_is_reported_undeliverable() {
        let uuid = Uuid::new_v4();
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        drop(rx);
        let clients = Arc::new(RwLock::new(HashMap::from([(uuid, tx)])));
        assert!(
            !deliver_offer_to_localhost_client(&clients, arbitrary_response(), &[uuid]),
            "a send into a closed client channel must be reported undeliverable"
        );
    }

    #[test]
    fn live_client_receives_the_offer() {
        let uuid = Uuid::new_v4();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let clients = Arc::new(RwLock::new(HashMap::from([(uuid, tx)])));
        assert!(deliver_offer_to_localhost_client(
            &clients,
            arbitrary_response(),
            &[uuid]
        ));
        assert!(
            rx.try_recv().is_ok(),
            "the live client must get the payload"
        );
    }
}
