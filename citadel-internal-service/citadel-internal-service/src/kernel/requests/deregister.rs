use crate::kernel::handover::{removal_note, THIS_AGENT};
use crate::kernel::kept_files::accounts::Accounts;
use crate::kernel::kept_files::removal::{self, received_by};
use crate::kernel::kept_messages::give::AGENT;
use crate::kernel::reconnect::LinkState;
use crate::kernel::requests::file::browser_payload::{discard_soon, remove_request_dir_soon};
use crate::kernel::requests::signed_in::giver;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::resume::wall_clock_ms;
use crate::kernel::session_route::SessionRoute;
use crate::kernel::{CitadelWorkspaceService, Connection};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    DeregisterFailure, DeregisterSuccess, InternalServiceRequest, InternalServiceResponse,
    LeaseHolder, RemovalNote,
};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{
    DeregisterFromHypernode, NodeRequest, NodeResult, PersistenceHandler, Ratchet,
    VirtualTargetType,
};
use futures::StreamExt;
use std::time::Duration;
use uuid::Uuid;

/// How long to wait for the protocol to say whether the account is gone.
///
/// The alternative to a bound is a handler that never answers, which reaches
/// the user as the sign-out modal spinning forever.
const DEREGISTER_WAIT: Duration = Duration::from_secs(30);

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::Deregister { request_id, cid } = request else {
        unreachable!("Should never happen if programmed properly")
    };

    info!(target: "citadel", "Processing Deregister request for CID {cid}");

    let remote = this.remote();

    // Create the deregister request using the C2S connection type
    // This permanently removes the account from the server
    let request = NodeRequest::DeregisterFromHypernode(DeregisterFromHypernode {
        session_cid: cid,
        v_conn_type: VirtualTargetType::LocalGroupServer { session_cid: cid },
    });

    let failure = |message: String| {
        Some(HandledRequestResult {
            response: InternalServiceResponse::DeregisterFailure(DeregisterFailure {
                cid,
                message,
                request_id: Some(request_id),
            }),
            uuid,
        })
    };

    // `remote.send` resolves when the SDK's mpsc channel ACCEPTS the request --
    // before its node loop has dequeued it, as `file/upload.rs` documents at
    // length for the same call. This handler used to report DeregisterSuccess
    // on that, so "delete my account permanently" answered yes to a request
    // that had been queued and nothing more. CI measured the consequence
    // directly: `Deregister success: true` followed by `Can login after
    // deregister: true` -- the account was still there, and the person had been
    // told it was gone.
    //
    // The subscription carries the protocol's own answer, including a `success`
    // flag for a deregistration the server refused.
    // The server ends the session when it deletes the account. Marked first, so the drop
    // that follows is not taken for one to reconnect; unmarked if the account stays.
    let ending = move_link(this, cid, LinkState::Up, LinkState::Ending);
    let failure = |message: String| {
        if ending {
            move_link(this, cid, LinkState::Ending, LinkState::Up);
        }
        failure(message)
    };

    // Asked now: the account's record of what it received goes with the account.
    let backend = remote.account_manager().get_persistence_handler().clone();
    let received = match received_by(backend.ledger(cid).as_ref(), THIS_AGENT).await {
        Ok(received) => received,
        Err(err) => return failure(format!("Failed to read what the account received: {err}")),
    };

    // Signed now, since the key goes with the account, and kept once the server says it is gone.
    let note = match giver(this) {
        LeaseHolder::InPageAgent => deletion_note(&backend, cid).await,
        LeaseHolder::InstalledAgent => None,
    };

    let mut subscription = match remote.send_callback_subscription(request).await {
        Ok(subscription) => subscription,
        Err(err) => return failure(format!("Failed to deregister: {err:?}")),
    };

    let outcome = citadel_io::time::timeout(DEREGISTER_WAIT, async {
        while let Some(event) = subscription.next().await {
            if let NodeResult::DeRegistration(dereg) = event {
                return Some(dereg.success);
            }
        }
        None
    })
    .await;

    match outcome {
        Ok(Some(true)) => {
            if let Some(note) = note {
                if let Err(err) = this.removals.note(note).await {
                    warn!(target: "citadel", "{cid}: the installed agent will not hear that this account was deleted: {err}");
                }
            }
            // Removed only now. Removing it first -- which is what this did --
            // takes the session out of the map whatever the protocol decides,
            // so a REFUSED deregistration left a live SDK session with no entry
            // representing it: gone from the UI, still connected, unreachable.
            let removed = this.server_connection_map.write().remove(&cid);
            // Its ILM records what arrives in the account's conversations: done before they go.
            this.ilm_hosts.stop_and_let_go(cid).await;
            this.account_removed(cid);
            this.prune_cid_scoped_state(cid, None);
            #[cfg(feature = "vpn")]
            crate::kernel::vpn::signed_out::signed_out(this, cid);
            if let Ok(files) = this.files() {
                removal::remove(files.as_ref(), received).await;
            }
            if let Some(vault) = this.revfs_vault.get() {
                let forgotten =
                    crate::kernel::revfs_seed::rooted::forget(vault, &backend, cid).await;
                if let Err(err) = forgotten {
                    warn!(target: "citadel", "{cid}: a deleted account's file keys were not removed: {err}");
                }
            }
            if let Err(err) = this.set_by.forget(cid).await {
                warn!(target: "citadel", "{cid}: other versions of a deleted account were not removed: {err}");
            }
            if let Err(err) = this.known_accounts.forget(cid).await {
                warn!(target: "citadel", "{cid}: what was remembered of a deleted account was not removed: {err}");
            }
            // Its keys too, where the name may be anybody's next.
            if !this.connection_owner_checked {
                let kept = match this.handover_side() {
                    Ok(side) => side.remove_account(cid).await,
                    Err(refused) => Err(refused),
                };
                if let Err((_, err)) = kept {
                    warn!(target: "citadel", "{cid}: a deleted account's keys were not removed: {err}");
                }
            }
            // What was said in it was the account's too, and is kept outside its own record.
            let conversations = backend.ledger(AGENT);
            if let Err(err) = this.conversations.forget(conversations.as_ref(), cid).await {
                warn!(target: "citadel", "{cid}: a deleted account's conversations were not removed: {err}");
            }
            info!(target: "citadel", "Deregister successful for CID {cid}");
            // Every other window of the account is told it is gone, as a logout tells them.
            if let Some(mut conn) = removed {
                discard_files_being_sent(this, &mut conn);
                let gone = InternalServiceResponse::DeregisterSuccess(DeregisterSuccess {
                    cid,
                    request_id: None,
                });
                SessionRoute::new(conn.subscribers, this.tx_to_localhost_clients.clone())
                    .send_to_others(uuid, gone);
            }
            Some(HandledRequestResult {
                response: InternalServiceResponse::DeregisterSuccess(DeregisterSuccess {
                    cid,
                    request_id: Some(request_id),
                }),
                uuid,
            })
        }
        Ok(Some(false)) => {
            warn!(target: "citadel", "Deregister refused by the protocol for CID {cid}");
            failure("The server refused to deregister this account".to_string())
        }
        Ok(None) => {
            warn!(target: "citadel", "Deregister subscription ended with no answer for CID {cid}");
            failure("The deregistration ended without an answer".to_string())
        }
        Err(_) => {
            warn!(target: "citadel", "Deregister timed out after {DEREGISTER_WAIT:?} for CID {cid}");
            failure(format!(
                "No answer to the deregistration within {DEREGISTER_WAIT:?}; the account may still exist"
            ))
        }
    }
}

async fn deletion_note<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    cid: u64,
) -> Option<RemovalNote> {
    let account = accounts.get_cnac_by_cid(cid).await.ok()??;
    let key = account.p2p_signing_key()?;
    Some(removal_note::deleted(&key, cid, wall_clock_ms()))
}

/// Removes what the account was sending: copies still being staged, and those a transfer that
/// will not end was reading. What it received is removed beside this, and what it held for its peers, by the SDK.
fn discard_files_being_sent<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    conn: &mut Connection<R>,
) {
    discard_soon(this, conn.staged_uploads.take_all());
    for dir in conn.send_correlations.take_payload_dirs() {
        remove_request_dir_soon(this, dir);
    }
}

/// Move the session's link from `from` to `to`; false if it was not at `from`.
fn move_link<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    from: LinkState,
    to: LinkState,
) -> bool {
    let mut lock = this.server_connection_map.write();
    match lock.get_mut(&cid) {
        Some(conn) if conn.link == from => {
            conn.link = to;
            true
        }
        _ => false,
    }
}
