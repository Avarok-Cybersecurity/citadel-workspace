//! `ReceivedFileAction`: open a file the agent received with the system's default
//! application, show it in the system file manager, or only say whether it may be opened.
//!
//! Gates, in order: the session is this connection's (the ownership gate, requests/mod.rs);
//! the agent recorded the file for this session (received_lookup.rs), and what is used is that
//! record, never the page's path; the recorded path, canonicalised now, is a regular file
//! inside the SDK's transfer directory and still the file recorded (confinement.rs, shared with
//! `ReadPulledFileChunk`); and, for `Open` only, it is not a program or script
//! (executable.rs). Only then is the launcher the service was built with called.

use super::confinement::{open_confined, ConfinementError};
use super::executable;
use super::os_launcher::OsLauncher;
use super::read_pulled::{sdk_transfer_root, GONE, REPLACED};
use super::received_lookup::find;
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::handover::THIS_AGENT;
use crate::kernel::pulled_reads::{PulledKey, Recorded};
use crate::kernel::received_reads::held_elsewhere;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, LeaseHolder, ReceivedFileActionFailure,
    ReceivedFileActionKind, ReceivedFileActionSuccess, ReceivedFileRefusal,
};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;
use std::path::Path;
use uuid::Uuid;

/// Why an action was refused, with the sentence the person is shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Refused {
    pub refusal: ReceivedFileRefusal,
    pub message: &'static str,
}

impl Refused {
    pub(crate) fn of(refusal: ReceivedFileRefusal) -> Self {
        use ReceivedFileRefusal::*;
        let message = match refusal {
            NotReceived => "this file was not received by this computer, so it is not opened from here",
            Gone => GONE,
            Replaced => REPLACED,
            OutsideTransfers => {
                "this file is not in the folder where received files are kept, so it is not opened"
            }
            NotAFile => "this is not a regular file, so it is not opened",
            Executable => {
                "this file can run a program, so it is not opened directly; show it in its folder instead"
            }
            LaunchFailed => "this computer could not open the file or show its folder",
            // Only the installed agent acts on files, so the other holder is the browser.
            HeldElsewhere => held_elsewhere(LeaseHolder::InPageAgent),
            NoFilesystem => "this computer keeps no received files, so there is nothing to open",
        };
        Self { refusal, message }
    }
}

fn refused_for(error: ConfinementError) -> Refused {
    use ConfinementError::*;
    Refused::of(match error {
        RootUnavailable(_) | Missing(_) => ReceivedFileRefusal::Gone,
        Outside => ReceivedFileRefusal::OutsideTransfers,
        Unopenable(_) | Unreadable(_) | NotRegular => ReceivedFileRefusal::NotAFile,
        Unidentifiable(_) | Replaced => ReceivedFileRefusal::Replaced,
    })
}

/// Checks `recorded` against `root`, then does `action` with `launcher`. Ok: whether `Open`
/// is allowed for the file.
pub(crate) fn act(
    root: &Path,
    recorded: &Recorded,
    action: ReceivedFileActionKind,
    launcher: &dyn OsLauncher,
) -> Result<bool, Refused> {
    // The open file ends with this block, so the program opening it finds it closed.
    let (openable, path) = {
        let confined =
            open_confined(root, &recorded.saved, &recorded.identity).map_err(refused_for)?;
        let openable = executable::openable(&confined.path, &confined.metadata);
        (openable, confined.path)
    };
    let launched = match action {
        ReceivedFileActionKind::Inspect => return Ok(openable),
        ReceivedFileActionKind::Open if !openable => {
            return Err(Refused::of(ReceivedFileRefusal::Executable))
        }
        ReceivedFileActionKind::Open => launcher.open(&path),
        ReceivedFileActionKind::Reveal => launcher.reveal(&path),
    };
    launched.map(|()| openable).map_err(|e| {
        warn!(target: "citadel", "{action:?} of a received file failed: {e}");
        Refused::of(ReceivedFileRefusal::LaunchFailed)
    })
}

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::ReceivedFileAction {
        request_id,
        cid,
        peer_cid,
        virtual_directory,
        action,
        object_id,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };
    let key = PulledKey {
        peer_cid,
        virtual_directory,
        transfer: object_id,
    };
    let request_id = Some(request_id);
    let response = match run(this, cid, &key, action).await {
        Ok(openable) => {
            InternalServiceResponse::ReceivedFileActionSuccess(ReceivedFileActionSuccess {
                cid,
                request_id,
                action,
                openable,
            })
        }
        Err(Refused { refusal, message }) => {
            InternalServiceResponse::ReceivedFileActionFailure(ReceivedFileActionFailure {
                cid,
                request_id,
                action,
                refusal,
                message: message.to_string(),
            })
        }
    };
    Some(HandledRequestResult { response, uuid })
}

async fn run<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    key: &PulledKey,
    action: ReceivedFileActionKind,
) -> Result<bool, Refused> {
    let root = sdk_transfer_root(this.remote().account_manager().get_backend_type())
        .map_err(|_| Refused::of(ReceivedFileRefusal::NoFilesystem))?;
    let store = HostKv::account(this.host_io(), cid);
    let tables = &*this.server_connection_map;
    let recorded = find(tables, &store, THIS_AGENT, cid, key).await?;
    let launcher = this.os_launcher.clone();
    tokio::task::spawn_blocking(move || act(&root, &recorded, action, &*launcher))
        .await
        .map_err(|e| {
            warn!(target: "citadel", "a received-file action did not finish: {e}");
            Refused::of(ReceivedFileRefusal::LaunchFailed)
        })?
}

#[cfg(test)]
#[path = "received_action_tests.rs"]
mod tests;
