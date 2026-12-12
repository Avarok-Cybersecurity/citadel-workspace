//! `StageUploadChunk`: writing one chunk of a browser file to its staging copy.
//!
//! The decisions are kernel/staged_uploads.rs and the file is kernel/files; this is the session
//! table between them. The first chunk reserves room for the whole file and begins it; later
//! chunks append. The staged copy is removed when the transfer that sends it ends
//! (browser_payload.rs), and pruned after `TEMP_FILE_TTL` if it is never sent.

use super::browser_payload::discard_soon;
use super::upload::{schedule_temp_dir_cleanup, TEMP_FILE_TTL};
use crate::kernel::files::staged::StagedFile;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::staged_uploads::{plan_chunk, ChunkPlan, StagedUpload};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, StageUploadChunkFailure,
    StageUploadChunkSuccess,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;
use web_time::Instant;

const NO_SESSION: &str = "stage: Server Connection Not Found";

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::StageUploadChunk {
        request_id,
        cid,
        upload_id,
        file_name,
        total_size,
        offset,
        data,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };
    let outcome = stage(this, cid, upload_id, &file_name, total_size, offset, data).await;
    let response = match outcome {
        Ok(received) => InternalServiceResponse::StageUploadChunkSuccess(StageUploadChunkSuccess {
            cid,
            upload_id,
            received,
            request_id: Some(request_id),
        }),
        Err(message) => InternalServiceResponse::StageUploadChunkFailure(StageUploadChunkFailure {
            cid,
            upload_id,
            message,
            request_id: Some(request_id),
        }),
    };
    Some(HandledRequestResult { response, uuid })
}

async fn stage<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    upload_id: Uuid,
    file_name: &str,
    total: u64,
    offset: u64,
    data: Vec<u8>,
) -> Result<u64, String> {
    let (plan, stale) = {
        let mut lock = this.server_connection_map.write();
        let uploads = &mut lock.get_mut(&cid).ok_or(NO_SESSION)?.staged_uploads;
        let stale = uploads.prune(Instant::now(), TEMP_FILE_TTL);
        let plan = plan_chunk(uploads.get(&upload_id), offset, data.len(), total);
        let file = match plan {
            ChunkPlan::Append => uploads.get_mut(&upload_id).and_then(|u| u.file.take()),
            _ => None,
        };
        ((plan, file), stale)
    };
    discard_soon(this, stale);
    match plan {
        (ChunkPlan::Refuse(reason), _) => Err(reason),
        (ChunkPlan::Append, Some(file)) => append(this, cid, upload_id, file, data).await,
        (ChunkPlan::Append, None) => Err("the previous chunk is still being written".into()),
        (ChunkPlan::Start, _) => start(this, cid, upload_id, file_name, total, data).await,
    }
}

async fn append<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    upload_id: Uuid,
    mut file: StagedFile,
    data: Vec<u8>,
) -> Result<u64, String> {
    let written = file.append(&data).await;
    let mut lock = this.server_connection_map.write();
    let uploads = lock.get_mut(&cid).map(|conn| &mut conn.staged_uploads);
    let outcome = match (uploads, written) {
        (None, _) => Err(NO_SESSION.to_string()),
        (Some(uploads), Err(e)) => {
            // A half-written chunk leaves the copy unusable: drop it whole, and the browser
            // starts the file again.
            let _unusable = uploads.remove(&upload_id);
            Err(format!("could not write the chunk: {e}"))
        }
        (Some(uploads), Ok(())) => match uploads.get_mut(&upload_id) {
            None => Err("the staged upload was abandoned".to_string()),
            Some(upload) => {
                upload.received += data.len() as u64;
                upload.file = Some(file);
                return Ok(upload.received);
            }
        },
    };
    drop(lock);
    discard_soon(this, vec![file]);
    outcome
}

async fn start<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    upload_id: Uuid,
    file_name: &str,
    total: u64,
    data: Vec<u8>,
) -> Result<u64, String> {
    let files = this.files()?;
    let mut file = files.stage(file_name, total).await?;
    schedule_temp_dir_cleanup(files, file.dir.clone());
    if let Err(e) = file.append(&data).await {
        discard_soon(this, vec![file]);
        return Err(format!("could not write the chunk: {e}"));
    }
    let received = data.len() as u64;
    let upload = StagedUpload {
        file: Some(file),
        total,
        received,
        started: Instant::now(),
    };
    let refused = match this.server_connection_map.write().get_mut(&cid) {
        None => Some((NO_SESSION, upload)),
        Some(conn) => conn
            .staged_uploads
            .insert(upload_id, upload)
            .err()
            .map(|upload| ("that upload id is already in use on this session", upload)),
    };
    match refused {
        None => Ok(received),
        Some((reason, upload)) => {
            discard_soon(this, upload.file.into_iter().collect());
            Err(reason.into())
        }
    }
}
