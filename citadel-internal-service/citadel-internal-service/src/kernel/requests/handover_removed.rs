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
    AccountRecordKey, InternalServiceRequest, InternalServiceResponse, LeaseHolder, RemovalNote,
    SettledRemoval,
};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::Ratchet;
use parking_lot::Mutex;
use std::collections::{BTreeSet, HashSet};
use std::sync::Arc;
use uuid::Uuid;

/// More are not looked at, in one hand-over.
const AT_MOST: usize = 64;

/// Before a page's `request` is answered. The numbers it says are those of other
/// accounts than the ones here, which are left out of it (kernel/handover/other_accounts.rs).
pub(super) async fn before<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
    request: &mut InternalServiceRequest,
    reach: &Reach,
) -> BTreeSet<u64> {
    let accounts = this.remote().account_manager().get_persistence_handler();
    if giver(this) == LeaseHolder::InPageAgent {
        // Only a browser's agent that follows says it to the page (kernel/handover/standby.rs).
        let _unsent = this.removals.hears(accounts, request).await;
        return BTreeSet::new();
    }
    let InternalServiceRequest::ImportAccountRecords { records, .. } = request else {
        return BTreeSet::new();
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
    for record in &records.records {
        let AccountRecordKey::Account { cid } = record.key else {
            continue;
        };
        if record.bytes.is_some() && gone.contains(&cid) {
            make_way(this, cid).await;
        }
    }
    let me = LeaseHolder::InstalledAgent;
    let others = this.removals.keep_apart(accounts, records, me).await;
    this.account_proofs.gave_others(connection, &others);
    others
}

async fn make_way<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) {
    let _turn = this.manifest_turn.lock().await;
    let made = match this.handover_side() {
        Ok(side) => side.makes_way(cid).await,
        Err(why) => Err(why),
    };
    if let Err((_, why)) = made {
        warn!(target: "citadel", "[HANDOVER] the account that has the number of the removed {cid} is not taken yet: {why}");
    }
}

/// After it was answered.
pub(super) async fn after<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
    answer: &mut InternalServiceResponse,
    others: &BTreeSet<u64>,
    reach: &Reach,
) {
    if giver(this) == LeaseHolder::InPageAgent {
        return this.removals.tells(answer, wall_clock_ms()).await;
    }
    if let InternalServiceResponse::AccountRecordsExported(given) = answer {
        given.records.settled = Some(this.removals.told(connection));
        let another = this.account_proofs.others(connection).into_iter();
        given.records.another = Some(another.filter(|cid| reach.may_name(*cid)).collect());
    }
    let taken = matches!(answer, InternalServiceResponse::AccountRecordsImported(_));
    if taken && !others.is_empty() {
        let _turn = this.manifest_turn.lock().await;
        let stamped = match this.handover_side() {
            Ok(side) => side.stamp_anew(others).await,
            Err(why) => Err(why),
        };
        if let Err((_, why)) = stamped {
            warn!(target: "citadel", "[HANDOVER] {others:?} are not stamped as the newest: {why}");
        }
    }
}

/// Whether `connection` brings something said in an account of that number that was removed, or in
/// another account than the one that has the number here.
pub(super) async fn is_of_a_removed_one<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
    cid: u64,
) -> Result<bool, String> {
    let has = this.account_proofs.accounts(connection).contains(&cid);
    let holds_its_key = this.account_proofs.has_a_copy(connection, cid);
    Ok(!has && this.removals.knows(cid).await?
        || !holds_its_key
            && (this.account_proofs.others(connection).contains(&cid)
                || this.removals.has_another(cid).await?))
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
    let side = this.handover_side().map_err(|(_, why)| why)?;
    let _turn = this.manifest_turn.lock().await;
    // Not known: they count as changed here, and stay.
    let values = side.page_values_as_stamped().await.unwrap_or_else(|(_, why)| {
        warn!(target: "citadel", "[HANDOVER] when the page values were changed is not known: {why}");
        None
    });
    removals.removes(note.cid, &note.public_key, now_ms).await?;
    remove(this, note.cid).await?;
    let stamped = side.stamp_removal(note.cid, values).await;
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
