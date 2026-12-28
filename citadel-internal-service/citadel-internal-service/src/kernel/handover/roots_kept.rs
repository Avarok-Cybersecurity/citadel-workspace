//! What becomes of an account's recovery roots when a record of it is taken, or is not: they are
//! added to each other, and none is dropped (roots_port.rs).

use super::recognised::sent;
use super::roots_in_record::RootsInRecord;
use super::roots_port::RootsPort;
use super::vault_drop::all_held_there;
use crate::kernel::recovery_domain;
use crate::kernel::revfs_seed::rooted::{keys_of, openable, openable_with, put_together};
use crate::kernel::revfs_seed::{FileKeys, Roots, SeedRecords};
use citadel_internal_service_types::{AccountRecord, AccountRecordKey, LeaseHolder};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::Ratchet;

impl RootsPort {
    /// Why this agent keeps its own copy of `cid`. A browser: it opens a root there that neither
    /// the incoming record nor the installed agent is shown to have. The installed agent: it
    /// cannot read its roots, so it cannot put them into the record that would replace them.
    pub(super) async fn keeps_own(&self, cid: u64, incoming: &dyn SeedRecords) -> Option<String> {
        if self.me == LeaseHolder::InstalledAgent {
            return self.unreadable_here(cid).await;
        }
        match self.covered(cid, incoming).await {
            Ok(true) => None,
            Ok(false) => Some("it has a recovery root the installed agent does not".to_string()),
            Err(why) => Some(format!("its recovery roots could not be compared: {why}")),
        }
    }

    /// Whether `incoming`, sent with `records`, has every file key kept here for `cid`; `None` where
    /// none is.
    pub(super) async fn has_the_keys<R: Ratchet>(
        &self,
        cid: u64,
        incoming: &RootsInRecord<R>,
        records: &[AccountRecord],
    ) -> Result<Option<bool>, String> {
        let vault = self.vault()?;
        let kept = vault.file_keys().await?;
        let kept = kept.of(cid);
        if kept.is_empty() {
            return Ok(None);
        }
        let mut theirs = match sent(records, AccountRecordKey::FileKeys) {
            Some(bytes) => FileKeys::decode(bytes)?.of(cid).to_vec(),
            None => Vec::new(),
        };
        if let Some(server) = incoming.known().server {
            let domain = recovery_domain::of_server(&server)?.to_string();
            let ring = sent(records, AccountRecordKey::RevfsVault);
            for roots in openable_with(vault, ring, &incoming.entries, cid).await? {
                theirs.extend(keys_of(&roots, &domain, cid)?);
            }
        }
        Ok(Some(
            kept.iter().all(|key| theirs.iter().any(|one| one.is(key))),
        ))
    }

    /// Whether what came with `records` has a secret of `cid` that is here: `incoming` opens a
    /// recovery root of it, or a file key made from one is among the keys sent.
    pub(super) async fn shares_a_root<R: Ratchet>(
        &self,
        cid: u64,
        incoming: &RootsInRecord<R>,
        records: &[AccountRecord],
    ) -> Result<bool, String> {
        let vault = self.vault()?;
        let own: &dyn SeedRecords = self.accounts.as_ref();
        let Some(own) = openable(vault, own, cid).await? else {
            return Ok(false);
        };
        if let Some(keys) = sent(records, AccountRecordKey::FileKeys) {
            let theirs = FileKeys::decode(keys)?;
            let domain = self.accounts.domain(cid).await?;
            let mut mine = keys_of(&own, &domain, cid)?.into_iter();
            if mine.any(|key| theirs.of(cid).iter().any(|one| one.is(&key))) {
                return Ok(true);
            }
        }
        let ring = sent(records, AccountRecordKey::RevfsVault);
        let theirs = openable_with(vault, ring, &incoming.entries, cid).await?;
        let shares = |roots: &Roots| roots.all().any(|root| own.holds(root));
        Ok(theirs.iter().any(shares))
    }

    async fn unreadable_here(&self, cid: u64) -> Option<String> {
        let records: &dyn SeedRecords = self.accounts.as_ref();
        let read = match self.vault() {
            Ok(vault) => openable(vault, records, cid).await,
            Err(why) => Err(why),
        };
        read.err()
            .map(|why| format!("its recovery roots here could not be read: {why}"))
    }

    async fn covered(&self, cid: u64, incoming: &dyn SeedRecords) -> Result<bool, String> {
        let vault = self.vault()?;
        let records: &dyn SeedRecords = self.accounts.as_ref();
        let Some(own) = openable(vault, records, cid).await? else {
            return Ok(true);
        };
        let theirs = openable(vault, incoming, cid).await?;
        if theirs.is_some_and(|theirs| own.all().all(|root| theirs.holds(root))) {
            return Ok(true);
        }
        let keys = keys_of(&own, &self.accounts.domain(cid).await?, cid)?;
        Ok(all_held_there(&keys, vault.file_keys().await?.of(cid)))
    }

    /// Puts this agent's roots of `cid` into `incoming`, before the record takes the place of the
    /// account here: in the same write, so no stop in between leaves it without them. The
    /// installed agent's own stay first; a browser's own come after the writer's.
    pub(super) async fn keep_own(
        &self,
        cid: u64,
        incoming: &dyn SeedRecords,
    ) -> Result<(), String> {
        let vault = self.vault()?;
        let records: &dyn SeedRecords = self.accounts.as_ref();
        let own = openable(vault, records, cid).await?;
        let theirs = openable(vault, incoming, cid).await.unwrap_or_else(|why| {
            warn!(target: "citadel", "[HANDOVER] {cid}: the incoming record's recovery roots are not taken: {why}");
            None
        });
        match (self.me, own, theirs) {
            (LeaseHolder::InstalledAgent, Some(own), theirs) => {
                put_together(vault, incoming, cid, own, theirs.as_ref()).await
            }
            (LeaseHolder::InstalledAgent, None, Some(theirs)) => {
                put_together(vault, incoming, cid, theirs, None).await
            }
            (LeaseHolder::InPageAgent, Some(own), Some(theirs)) => {
                put_together(vault, incoming, cid, theirs, Some(&own)).await
            }
            (_, _, _) => Ok(()),
        }
    }

    /// A record of `cid` that is not taken: the roots in it that this agent lacks are added.
    pub(super) async fn add_roots_of(
        &self,
        cid: u64,
        superseded: &dyn SeedRecords,
    ) -> Result<(), String> {
        let vault = self.vault()?;
        let Some(theirs) = openable(vault, superseded, cid).await? else {
            return Ok(());
        };
        let records: &dyn SeedRecords = self.accounts.as_ref();
        let _records = vault.accounts.records.lock().await;
        let own = openable(vault, records, cid).await?;
        let (first, second) = match own {
            Some(own) if theirs.all().all(|root| own.holds(root)) => return Ok(()),
            Some(own) => (own, Some(theirs)),
            None => (theirs, None),
        };
        info!(target: "citadel", "[HANDOVER] {cid}: a recovery root another agent of this device had is added");
        put_together(vault, records, cid, first, second.as_ref()).await
    }
}
