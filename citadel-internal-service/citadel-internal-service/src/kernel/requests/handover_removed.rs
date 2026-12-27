//! Accounts deleted in the browser while this agent was away (kernel/handover/removals.rs), at a
//! hand-over: each is removed here before the browser's records are taken, and a copy of one
//! already removed is not taken.

use crate::kernel::handover::removed_copies::of;
use crate::kernel::handover::{removal_note, Reach};
use crate::kernel::requests::remove_local_account::remove;
use crate::kernel::requests::signed_in::giver;
use crate::kernel::resume::wall_clock_ms;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, LeaseHolder, RemovalNote, SettledRemoval,
};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::Ratchet;
use parking_lot::Mutex;
use std::collections::{BTreeSet, HashSet};
use std::sync::Arc;
use uuid::Uuid;

/// More are not looked at, in one hand-over.
const AT_MOST: usize = 64;

/// Before a page's `request` is answered.
pub(super) async fn before<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
    request: &mut InternalServiceRequest,
    reach: &Reach,
) {
    if giver(this) == LeaseHolder::InPageAgent {
        return this.removals.hears::<R>(request).await;
    }
    let InternalServiceRequest::ImportAccountRecords { records, .. } = request else {
        return;
    };
    let notes = records.removed.take().unwrap_or_default();
    let (now, mut seen, mut gone) = (wall_clock_ms(), BTreeSet::new(), BTreeSet::new());
    for note in notes.iter().take(AT_MOST) {
        // Checked before anything here is looked up: whoever does not hold the key hears nothing.
        if !removal_note::holds(note, now) || !seen.insert(note.cid) {
            continue;
        }
        let done = settle(this, note, reach, now).await;
        if done == Done::Removed {
            let _new = gone.insert(note.cid);
        }
        if done != Done::Later {
            let (cid, made_at_ms) = (note.cid, note.made_at_ms);
            let settled = SettledRemoval { cid, made_at_ms };
            this.removals.answer(connection, settled);
        }
    }
    // The browser says the same of these, by its own count of what is newer.
    let theirs = |key| of(key).is_some_and(|cid| gone.contains(&cid));
    (records.records).retain(|record| record.bytes.is_some() || !theirs(record.key));
    // A browser may still have an older copy of one removed here before.
    this.removals.leave_out::<R>(records).await;
}

/// After it was answered.
pub(super) async fn after<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
    answer: &mut InternalServiceResponse,
) {
    if giver(this) == LeaseHolder::InPageAgent {
        return this.removals.tells(answer, wall_clock_ms()).await;
    }
    if let InternalServiceResponse::AccountRecordsExported(given) = answer {
        given.records.settled = Some(this.removals.told(connection));
    }
}

/// Whether `connection` brings something said or received in an account of that number that was
/// removed: another account may have the number since.
pub(super) async fn is_of_a_removed_one<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
    cid: u64,
) -> Result<bool, String> {
    let has = this.account_proofs.accounts(connection).contains(&cid);
    Ok(!has && this.removals.knows(cid).await?)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Done {
    Removed,
    /// There is no account of that number here, or it is another.
    NotHere,
    /// Nothing was removed, and the note is to come again.
    Later,
}

async fn settle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    note: &RemovalNote,
    reach: &Reach,
    now_ms: u64,
) -> Done {
    let cid = note.cid;
    let accounts = this.remote().account_manager().get_persistence_handler();
    let account = match accounts.get_cnac_by_cid(cid).await {
        Ok(Some(account)) => account,
        held => {
            let unread = match held {
                Ok(_) => accounts.accounts_not_loaded().await.ok(),
                Err(_) => None,
            };
            // Told only to one who may hear that it is here.
            return match unread.is_none_or(|unread| unread.contains(&cid)) && reach.may_name(cid) {
                true => Done::Later,
                false => Done::NotHere,
            };
        }
    };
    let key = account.p2p_signing_key().map(|key| key.public_key());
    if key.as_ref() != Some(&note.public_key) {
        return Done::NotHere;
    }
    let Some(_no_sign_in) = signed_out(this, cid, account.get_username()) else {
        info!(target: "citadel", "[HANDOVER] account {cid} was deleted in the browser and is signed in here: it stays for now");
        return Done::Later;
    };
    match removed(this, note, now_ms).await {
        Ok(()) => {
            info!(target: "citadel", "[HANDOVER] account {cid} was deleted in the browser, and is removed here");
            Done::Removed
        }
        Err(why) => {
            warn!(target: "citadel", "[HANDOVER] account {cid} was deleted in the browser and could not be removed here: {why}");
            Done::Later
        }
    }
}

async fn removed<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    note: &RemovalNote,
    now_ms: u64,
) -> Result<(), String> {
    let removals = &this.removals;
    removals.removes(note.cid, &note.public_key, now_ms).await?;
    remove(this, note.cid).await?;
    let side = this.handover_side().map_err(|(_, why)| why)?;
    let stamped = side.stamp_removal(note.cid).await;
    stamped.map_err(|(_, why)| why)
}

/// Held while an account is removed: it signs in nowhere here meanwhile.
struct NoSignIn {
    connecting: Arc<Mutex<HashSet<String>>>,
    username: String,
}

impl Drop for NoSignIn {
    fn drop(&mut self) {
        let _was = self.connecting.lock().remove(&self.username);
    }
}

/// `None` for an account with a session here, one that is reconnecting included, or one that is
/// signing in: by a person, or with the credential of a session handed over.
fn signed_out<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    username: String,
) -> Option<NoSignIn> {
    let connecting = this.connecting_usernames.clone();
    if !connecting.lock().insert(username.clone()) {
        return None;
    }
    let held = NoSignIn {
        connecting,
        username,
    };
    (!this.server_connection_map.read().contains_key(&cid)).then_some(held)
}
