use crate::kernel::files::AgentFiles;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::send_correlation::PendingStore;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    FileSource, InternalServiceRequest, InternalServiceResponse, SendFileRequestFailure,
    SendFileRequestSuccess,
};
use citadel_sdk::logging::{error, info, warn};
use citadel_sdk::prelude::{
    NetworkError, NodeRequest, Ratchet, SendObject, TransferType, VirtualTargetType,
};
use std::path::PathBuf;
use std::sync::Arc;
use uuid::Uuid;
use web_time::Duration;

/// Maximum accepted payload size for `FileSource::ByteContents`.
///
/// Caps the RAM a single request can demand before any disk I/O happens.
/// The constant is chosen to be reachable from real callers (i.e. the
/// guard actually fires) rather than a number large enough to be defeated
/// by transport-layer framing earlier in the stack:
///
///   * The WebSocket/JSON transport (used by the browser UI) encodes
///     payloads via `serde_json::to_string`, where a `Vec<u8>` expands
///     by roughly 3-4x. The resulting JSON must fit within the WS frame
///     limit, so the largest raw `data.len()` that survives serialization
///     is somewhere near 16 MiB.
///   * The TCP transport uses `bincode2` (binary framing via
///     `SerializingCodec` over a 64 MiB `LengthDelimitedCodec`) and does
///     not incur the JSON expansion, but the cap is applied uniformly so
///     behaviour does not depend on which transport happens to be in use.
///   * The browser-side workspace UI applies a much stricter cap (a few
///     MiB) before invoking this path.
///
/// 16 MiB therefore sits at the natural ceiling of the WebSocket framing
/// layer while still being multiple orders of magnitude above any sane
/// browser upload. Larger transfers must use the native `PickFile` flow,
/// which streams the file from disk and bypasses both this cap and the
/// JSON expansion entirely.
///
/// ## Not a pre-deserialization backstop
/// This guard fires in `handle()` *after* serde has already deserialized the
/// full `Vec<u8>` into RAM — it bounds what the SDK is asked to send, not the
/// transient memory serde allocates while decoding the frame. The actual
/// pre-deserialization defense is the transport frame limit (the bincode2
/// path uses a 64 MiB `LengthDelimitedCodec`; the WebSocket path is bounded
/// by its own frame cap). A client that streams a multi-GiB frame is stopped
/// by that codec limit, not by this constant.
const MAX_BYTE_CONTENTS_BYTES: usize = 16 * 1024 * 1024; // 16 MiB

/// Aggregate ceiling on bytes currently materialised under the shared
/// browser-transfer root. The per-request `MAX_BYTE_CONTENTS_BYTES` cap bounds
/// a single upload, but without an aggregate cap a client could fire many
/// concurrent uploads and accumulate `N × 16 MiB` on disk before the 10-minute
/// TTL cleanup fires. Before materialising, we sum the existing payloads and
/// reject the request if it would push the total past this bound. It is a
/// best-effort guard (a concurrent racer can briefly overshoot), not a hard
/// quota — the intent is to deny disk-exhaustion, not to meter to the byte.
/// It equals the ceiling on one staged browser file (kernel/staged_uploads.rs),
/// so a file at that ceiling always fits an otherwise empty root; payloads
/// leave the root when their transfer ends (browser_payload.rs).
pub(crate) const MAX_BROWSER_TRANSFER_TOTAL_BYTES: u64 =
    crate::kernel::staged_uploads::MAX_STAGED_UPLOAD_BYTES;

/// How long a `ByteContents` temp file persists before the cleanup task
/// removes it.
///
/// The lifetime must outlive the SDK's `process_outbound_file` call - which
/// runs *after* `remote.send(...).await` resolves in this handler, on the
/// SDK's main node loop after dequeuing the request. Once the SDK has
/// `File::open`'d the path, the file may be unlinked safely on POSIX (the
/// inode persists for the open FD until close).
///
/// 10 minutes is comfortably longer than any realistic dequeue + open
/// latency under saturation, and bounds disk-leak from a crash to that
/// window even without an external sweeper. The bound matters because the
/// 16 MiB per-file cap (`MAX_BYTE_CONTENTS_BYTES`) keeps the worst-case
/// leak bounded in absolute terms.
pub(super) const TEMP_FILE_TTL: Duration = Duration::from_secs(600);

/// Removes a staged file's directory once `TEMP_FILE_TTL` has passed, for files whose sends
/// outlive that (files/host.rs): usually it is already gone, removed when its transfer ended.
///
/// It is not removed at handler exit: `remote.send(req).await` resolves when the request is
/// accepted by the SDK's channel, before the node has opened the file, so an unlink there would
/// race the open and silently drop the transfer.
///
/// A store that reads a file as it is sent keeps it until its transfer ends, however long the
/// other side takes to accept it; one that is never sent is pruned from the session's table, and
/// whatever a closed page left is cleared when the next one starts.
pub(super) fn schedule_temp_dir_cleanup(files: Arc<dyn AgentFiles>, dir: PathBuf) {
    if !files.sends_survive_removal() {
        return;
    }
    crate::rt::spawn(async move {
        citadel_io::time::sleep(TEMP_FILE_TTL).await;
        super::browser_payload::remove_request_dir(files.as_ref(), &dir).await;
    });
}

/// Stages raw byte contents as a file of their own, named as the receiver will see it. Returns
/// the path to send.
async fn materialize_byte_contents(
    files: Arc<dyn AgentFiles>,
    file_name: &str,
    data: Vec<u8>,
) -> Result<PathBuf, NetworkError> {
    let failed =
        |e: String| NetworkError::msg(format!("Failed to write browser file to temp: {e}"));
    let staged = files.stage(file_name, data.len() as u64).await;
    let mut staged = staged.map_err(failed)?;
    let (dir, path) = (staged.dir.clone(), staged.path.clone());
    if let Err(e) = staged.append(&data).await {
        staged.give_up().await;
        super::browser_payload::remove_request_dir(files.as_ref(), &dir).await;
        return Err(failed(e));
    }
    info!(target: "citadel", "Wrote browser file ({} bytes) to {path:?}", data.len());
    schedule_temp_dir_cleanup(files, dir);
    Ok(path)
}

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::SendFile {
        request_id,
        source,
        cid,
        peer_cid,
        chunk_size,
        transfer_type,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };
    let remote = this.remote().clone();

    // Validate the target session (and peer, if any) BEFORE resolving the
    // source. Materialising a `ByteContents` payload writes up to 16 MiB to
    // disk and keeps it for the cleanup TTL; doing that for a bogus `cid`
    // would let any local client spam the service into a disk-exhaustion DoS
    // that only fails *after* the write. This is a cheap early reject — the
    // `send_request` builder below re-checks under its own lock, which also
    // covers the rare disconnect-between-validation-and-build TOCTOU.
    {
        let lock = this.server_connection_map.read();
        let rejection: Option<&str> = match lock.get(&cid) {
            None => Some("upload: Server Connection Not Found"),
            Some(conn) => match peer_cid {
                Some(pc) if !conn.peers.contains_key(&pc) => Some("Peer Connection Not Found"),
                _ => None,
            },
        };
        drop(lock);
        if let Some(message) = rejection {
            return Some(HandledRequestResult {
                response: InternalServiceResponse::SendFileRequestFailure(SendFileRequestFailure {
                    cid,
                    message: message.to_string(),
                    request_id: Some(request_id),
                }),
                uuid,
            });
        }
    }

    // A RE-VFS store holds the account's key until it ends, and is refused while the account
    // is re-keyed (kernel/revfs_seed): it is sealed under the key the session holds now.
    let revfs_store = match &transfer_type {
        TransferType::RemoteEncryptedVirtualFilesystem {
            virtual_path,
            security_level,
        } => match crate::kernel::revfs_seed::begin_use(this.revfs_vault.get(), cid) {
            Ok(token) => Some((virtual_path.clone(), *security_level, token)),
            Err(message) => {
                return Some(HandledRequestResult {
                    response: InternalServiceResponse::SendFileRequestFailure(
                        SendFileRequestFailure {
                            cid,
                            message,
                            request_id: Some(request_id),
                        },
                    ),
                    uuid,
                })
            }
        },
        _ => None,
    };

    // Resolve the source to a filesystem path. For ByteContents, this also
    // schedules the temp-file cleanup (see `materialize_byte_contents`).
    //
    // PickFileRef is the only branch that needs the connection-map lock
    // here; ByteContents materialisation deliberately does its disk I/O
    // OUTSIDE any lock so concurrent connection-map writers are not
    // stalled by the spawn_blocking write.
    let is_browser_payload = matches!(
        source,
        FileSource::ByteContents { .. } | FileSource::StagedUpload { .. }
    );
    let resolved_path: Result<PathBuf, NetworkError> = match source {
        // Confined to paths THIS session picked. Accepting the path verbatim
        // meant whatever absolute path arrived on the socket was opened and
        // sent to the peer: the agent holds the ratchets, so the protocol
        // would faithfully encrypt and deliver the caller's own files to a
        // peer the caller controls. Script in the allowlisted page is the
        // reachable caller, and `PickFile` hands the browser real absolute
        // paths to ask for.
        //
        // This is exactly the legitimate flow and costs it nothing: the UI
        // only ever sends back a `Path` it received from `PickFile` on this
        // same session.
        FileSource::Path(path) => {
            // A caller that can already read the filesystem -- a native CLI or
            // desktop client over TCP -- gains nothing from being refused, and
            // refusing it would break that contract for no security. A browser
            // caller cannot read files at all, so for it an accepted path is a
            // real escalation. See
            // IOInterface::CALLER_CAN_ALREADY_READ_LOCAL_FILES.
            let picked = T::CALLER_CAN_ALREADY_READ_LOCAL_FILES || {
                let lock = this.server_connection_map.read();
                let ok = match lock.get(&cid) {
                    Some(conn) => crate::kernel::picked_files::was_picked(
                        &conn.picked_files,
                        &path,
                        web_time::Instant::now(),
                    ),
                    None => false,
                };
                drop(lock);
                ok
            };
            if picked {
                Ok(path)
            } else {
                // Does not echo the path back. The caller supplied it, so
                // repeating it teaches them nothing they did not know, and a
                // rejected path is exactly the kind of value that should not
                // be written into a log a probe can read.
                Err(NetworkError::msg(
                    "SendFile source must be a file chosen through this session's \
                     file picker. Use PickFile first and send the resulting \
                     PickFileRef, or send the bytes as ByteContents.",
                ))
            }
        }
        FileSource::PickFileRef {
            pick_file_request_id,
        } => {
            let lock = this.server_connection_map.read();
            match lock.get(&cid) {
                Some(conn) => {
                    // The two failures are different problems with different
                    // fixes. This reported both as "may have expired" -- and
                    // nothing expired anything, so the only diagnosis the user
                    // ever got named a cause that could not occur, and sent
                    // them to re-open a picker that would fail the same way.
                    match crate::kernel::picked_files::lookup(
                        &conn.picked_files,
                        &pick_file_request_id,
                        web_time::Instant::now(),
                    ) {
                        Ok(picked_info) => {
                            info!(target: "citadel", "Resolved PickFileRef {:?} to path {:?}",
                                pick_file_request_id, picked_info.file_path);
                            Ok(picked_info.file_path.clone())
                        }
                        Err(crate::kernel::picked_files::PickLookupFailure::Expired) => {
                            Err(NetworkError::msg(format!(
                                "The file picked for {:?} has expired; pick it again.",
                                pick_file_request_id
                            )))
                        }
                        Err(crate::kernel::picked_files::PickLookupFailure::Unknown) => {
                            Err(NetworkError::msg(format!(
                                "No file picker result for {:?} on this session.                                  It belongs to a different session, or the agent restarted.",
                                pick_file_request_id
                            )))
                        }
                    }
                }
                None => Err(NetworkError::msg(
                    "Connection not found for PickFileRef lookup",
                )),
            }
        }
        // A browser file staged chunk by chunk (staged_upload.rs), complete. Taken
        // from this session's table, so no other session can send it.
        FileSource::StagedUpload { upload_id } => this
            .server_connection_map
            .write()
            .get_mut(&cid)
            .ok_or_else(|| NetworkError::msg("upload: Server Connection Not Found"))
            .and_then(|conn| {
                conn.staged_uploads
                    .take_complete(&upload_id)
                    .map(|upload| upload.path)
                    .map_err(NetworkError::msg)
            }),
        FileSource::ByteContents { file_name, data } => {
            // Size guard: fail fast before any I/O.
            if data.len() > MAX_BYTE_CONTENTS_BYTES {
                Err(NetworkError::msg(format!(
                    "ByteContents payload of {} bytes exceeds the {} byte maximum",
                    data.len(),
                    MAX_BYTE_CONTENTS_BYTES
                )))
            } else {
                match this.files() {
                    Ok(files) => materialize_byte_contents(files, &file_name, data).await,
                    Err(e) => Err(NetworkError::msg(e)),
                }
            }
        }
    };

    // A browser payload is removed as soon as its transfer ends, whichever way
    // (requests/file/browser_payload.rs); the timer set when it was written is
    // only the backstop.
    let payload_dir: Option<PathBuf> = match &resolved_path {
        Ok(path) if is_browser_payload => super::browser_payload::request_dir_of(path),
        _ => None,
    };
    let discard_payload = |dir: &Option<PathBuf>| {
        if let Some(dir) = dir.clone() {
            super::browser_payload::remove_request_dir_soon(this, dir);
        }
    };

    let source = match resolved_path {
        Ok(path) => match this.files() {
            Ok(files) => files.source(&path).await.map_err(NetworkError::msg),
            Err(e) => Err(NetworkError::msg(e)),
        },
        Err(e) => Err(e),
    };

    // Build the NodeRequest under a brief lock, then drop the lock
    // before any await (the SDK `remote.send` below is async and must not
    // happen while the RwLock is held).
    let send_request: Result<NodeRequest, NetworkError> = match source {
        Ok(source) => {
            let lock = this.server_connection_map.read();
            match lock.get(&cid) {
                Some(conn) => {
                    if let Some(peer_cid) = peer_cid {
                        if conn.peers.contains_key(&peer_cid) {
                            // Use the deterministic `LocalGroupPeer { session_cid,
                            // peer_cid }` value the SDK expects, instead of
                            // requiring `peer_conn.remote.user()`. The previous
                            // implementation gated on `peer_conn.remote` being
                            // `Some`, which is only true on the side that called
                            // `connect_to_peer_custom`. For acceptor-side
                            // connections `remote` is `None` and the request
                            // failed with "Peer connection missing remote
                            // (acceptor-only connection cannot send files)" —
                            // which silently broke file transfer in either
                            // direction whenever the sender wasn't also the
                            // P2P initiator. Same shape we already use for
                            // messaging via the sink works for SendObject too.
                            Ok(NodeRequest::SendObject(SendObject {
                                source,
                                chunk_size,
                                session_cid: cid,
                                v_conn_type: VirtualTargetType::LocalGroupPeer {
                                    session_cid: cid,
                                    peer_cid,
                                },
                                transfer_type,
                            }))
                        } else {
                            Err(NetworkError::msg("Peer Connection Not Found"))
                        }
                    } else {
                        Ok(NodeRequest::SendObject(SendObject {
                            source,
                            chunk_size,
                            session_cid: cid,
                            v_conn_type: VirtualTargetType::LocalGroupServer { session_cid: cid },
                            transfer_type,
                        }))
                    }
                }
                None => {
                    error!(target: "citadel","upload: server connection not found");
                    Err(NetworkError::msg("upload: Server Connection Not Found"))
                }
            }
        }
        Err(e) => Err(e),
    }; // Lock dropped here - BEFORE any await

    match send_request {
        Ok(request) => {
            let result = remote.send_callback_subscription(request).await;
            match result {
                Ok(mut subscription) => {
                    info!(target: "citadel","InternalServiceRequest Send File Success");
                    // `SendFileRequestSuccess` only means "queued": the browser
                    // follows the transfer by its Sender ticks, which must name
                    // this request. See kernel/send_correlation.rs.
                    let ticket = subscription.callback_key().ticket.0;
                    if let Some(conn) = this.server_connection_map.write().get_mut(&cid) {
                        let revfs_store = revfs_store.map(|(path, level, token)| {
                            PendingStore::settled(&path, level, peer_cid, &conn.revfs_key, token)
                        });
                        conn.send_correlations.register(
                            ticket,
                            crate::kernel::send_correlation::PendingSend {
                                request_id,
                                payload_dir: payload_dir.clone(),
                                revfs_store,
                            },
                        );
                    }
                    let response =
                        InternalServiceResponse::SendFileRequestSuccess(SendFileRequestSuccess {
                            cid,
                            request_id: Some(request_id),
                        });
                    // "Queued" goes out first, so a later failure is never
                    // overtaken by it.
                    let _ = crate::kernel::send_response_to_tcp_client(
                        &this.tx_to_localhost_clients,
                        response,
                        uuid,
                    );
                    let this = this.clone();
                    crate::telemetry::span::spawn_in_current_span(async move {
                        use futures::StreamExt;
                        let first = citadel_io::time::timeout(
                            super::FIRST_EVENT_TIMEOUT,
                            subscription.next(),
                        )
                        .await;
                        let Ok(first) = first else {
                            warn!(target: "citadel", "upload: no event from the transfer within {:?}; no longer waiting for it", super::FIRST_EVENT_TIMEOUT);
                            return;
                        };
                        if let Some(evt) = first {
                            match super::refusal(&evt) {
                                Some(message) => {
                                    let refused = this
                                        .server_connection_map
                                        .write()
                                        .get_mut(&cid)
                                        .and_then(|conn| conn.send_correlations.take(ticket));
                                    if let Some(dir) = refused.and_then(|send| send.payload_dir) {
                                        super::browser_payload::remove_request_dir_soon(&this, dir);
                                    }
                                    let _ = crate::kernel::send_response_to_tcp_client(
                                        &this.tx_to_localhost_clients,
                                        InternalServiceResponse::SendFileRequestFailure(
                                            SendFileRequestFailure {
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
                                        crate::kernel::responses::handle_node_result(&this, evt)
                                            .await;
                                }
                            }
                        }
                    });
                    None
                }
                Err(err) => {
                    error!(target: "citadel","InternalServiceRequest Send File Failure");
                    discard_payload(&payload_dir);
                    let response =
                        InternalServiceResponse::SendFileRequestFailure(SendFileRequestFailure {
                            cid,
                            message: err.into_string(),
                            request_id: Some(request_id),
                        });
                    Some(HandledRequestResult { response, uuid })
                }
            }
        }
        Err(err) => {
            discard_payload(&payload_dir);
            let response =
                InternalServiceResponse::SendFileRequestFailure(SendFileRequestFailure {
                    cid,
                    message: err.into_string(),
                    request_id: Some(request_id),
                });
            Some(HandledRequestResult { response, uuid })
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
#[cfg(test)]
#[path = "upload_tests.rs"]
mod tests;
