//! What of an account record is this device's own to say when one is taken, and a record of an
//! account it does not have.

use super::accounts_port::AccountsPort;
use super::inbox_kept::{self, waiting};
use super::manifest::{digest, RecordDigest};
use super::page_records::merged;
use super::ports::{store_error, Stored};
use super::roots_in_record::RootsInRecord;
use super::servers_word::{keep_own_word, Web};
use super::set_by::Version;
use super::takeover::{NO_PEER, VALUES};
use super::unsent_superseded::{missing, outbound};
use super::Refusal;
use crate::kernel::conversations::window_inbox::WINDOW_INBOX_LIMITS;
use crate::kernel::ilm::rising::exclusive;
use crate::kernel::server_host;
use citadel_internal_service_types::{AccountRecordKey, LeaseHolder};
use citadel_sdk::logging::{error, info, warn};
use citadel_sdk::prelude::Ratchet;

impl<R: Ratchet> AccountsPort<R> {
    /// `incoming` says of the server what it said to this device (servers_word.rs).
    pub(super) async fn keep_own_word(
        &self,
        cid: u64,
        incoming: &RootsInRecord<R>,
    ) -> Result<(), Refusal> {
        let own = self.backend.stored_account_record(cid).await;
        let Some(own) = own.map_err(store_error)? else {
            return Ok(());
        };
        let own = RootsInRecord::<R>::read(cid, own)?;
        let web = own.entries.edit(|own| {
            let web = incoming.entries.edit(|theirs| keep_own_word(own, theirs));
            (web, false)
        });
        match web {
            Web::AsHere => {}
            Web::Taken => {
                info!(target: "citadel", "[HANDOVER] {cid}: this agent did not know where browsers reach the account's server, and has it from the browser")
            }
            Web::Dropped => {
                warn!(target: "citadel", "[HANDOVER] {cid}: the browser's record names another host for browsers than the account's own server; not taken")
            }
        }
        Ok(())
    }

    /// Why a browser keeps an account it signed in to by itself, under a signing key of its own: it
    /// has something the installed agent's copy does not, and that agent takes nothing of an
    /// account with another key. Named in the log once.
    pub(super) async fn keeps_what_only_it_has(
        &self,
        cid: u64,
        incoming: &RootsInRecord<R>,
    ) -> Option<String> {
        if self.me == LeaseHolder::InstalledAgent {
            return None;
        }
        let why = match self.only_here(cid, incoming).await {
            Ok(false) => {
                let _said = self.said.lock().remove(&cid);
                return None;
            }
            Ok(true) => "it was signed in to here by itself, and has something the installed agent's copy does not".to_string(),
            Err((_, why)) => format!("it could not be compared: {why}"),
        };
        if self.said.lock().insert(cid) {
            warn!(target: "citadel", "[HANDOVER] this browser keeps its own version of account {cid}: {why}");
        }
        Some(why)
    }

    async fn only_here(&self, cid: u64, incoming: &RootsInRecord<R>) -> Result<bool, Refusal> {
        let own = self.backend.stored_account_record(cid).await;
        let Some(own) = own.map_err(store_error)? else {
            return Ok(false);
        };
        let own = RootsInRecord::<R>::read(cid, own)?;
        if own.known().key == incoming.known().key {
            return Ok(false);
        }
        let (here, theirs) = (own.values(), incoming.values());
        let found = merged(cid, &here, &theirs);
        let frames = waiting(&theirs)?;
        let unsent = missing(cid, outbound(cid, &here), &outbound(cid, &theirs));
        Ok(!found.add.is_empty()
            || !found.left.is_empty()
            || !unsent.is_empty()
            || waiting(&here)?
                .iter()
                .any(|(_, frame)| !frames.iter().any(|(_, theirs)| theirs == frame)))
    }

    /// Remembers what each account here says of itself (known_accounts.rs).
    pub(super) async fn note(&self, stored: &Stored) {
        let Some(known) = &self.known else { return };
        for (key, record) in stored {
            let AccountRecordKey::Account { cid } = *key else {
                continue;
            };
            let noted = match RootsInRecord::<R>::read(cid, record.clone()) {
                Ok(own) => known.note(cid, own.known()).await,
                Err((_, why)) => Err(why),
            };
            if let Err(why) = noted {
                error!(target: "citadel", "[HANDOVER] {cid}: its signing key is not remembered beside it: {why}");
            }
        }
    }

    /// A browser's newer version of an account that runs here: what a person made in it is added,
    /// and the version itself is kept only for what could not be.
    pub(super) async fn merge_beside(&self, cid: u64, bytes: &[u8]) -> Result<(), Refusal> {
        let theirs = RootsInRecord::<R>::read(cid, bytes.to_vec())?;
        let (theirs_values, frames) = (theirs.values(), waiting(&theirs.values())?);
        let merge = async {
            let here = self
                .backend
                .get_byte_map_values_by_key(cid, NO_PEER, VALUES);
            let here = here.await.map_err(store_error)?;
            let found = merged(cid, &theirs_values, &here);
            let add = found.add.into_iter().map(|(key, value)| (key, Some(value)));
            let mut changes: Vec<_> = add.collect();
            if !frames.is_empty() {
                changes.extend(inbox_kept::merged(
                    cid,
                    &here,
                    frames,
                    &WINDOW_INBOX_LIMITS,
                )?);
            }
            if !changes.is_empty() {
                let change = self
                    .backend
                    .change_byte_map_values(cid, NO_PEER, VALUES, changes);
                change.await.map_err(store_error)?;
            }
            Ok::<_, Refusal>(found.left)
        };
        let left = exclusive(cid, merge).await?;
        if left.is_empty() {
            return Ok(());
        }
        warn!(target: "citadel", "[HANDOVER] {cid}: {} value(s) of the browser's version could not be put together with this one", left.len());
        self.set_by(cid, Version::Browsers, bytes).await
    }

    /// Puts a record in as an account this device does not have, or none that loads: what did not
    /// is set aside, and held_unread (recognised.rs) has said that this one may take its place. Whoever
    /// gave it chose all of it: the server judges it when it signs in.
    pub(super) async fn insert(&self, cid: u64, bytes: Vec<u8>) -> Result<RecordDigest, Refusal> {
        let incoming = RootsInRecord::<R>::read(cid, bytes)?;
        let host = incoming.entries.edit(|map| {
            let host = server_host::in_record(map).map(server_host::validated);
            (host.transpose(), false)
        });
        let _host = host.map_err(store_error)?;
        let kept = self.roots.keep_own(cid, &incoming.entries).await;
        kept.map_err(store_error)?;
        let bytes = incoming.written()?;
        let insert = self.backend.mend_account_record(bytes);
        let _cid = exclusive(cid, insert).await.map_err(store_error)?;
        let now = self.backend.stored_account_record(cid).await;
        Ok(digest(now.map_err(store_error)?.as_deref()))
    }
}

#[cfg(test)]
#[path = "accounts_taken_tests.rs"]
mod tests;
