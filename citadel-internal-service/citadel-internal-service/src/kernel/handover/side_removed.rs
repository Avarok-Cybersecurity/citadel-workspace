//! An account that goes from one side, with every record of its own.

use super::lease::writing_generation;
use super::manifest::{digest, Manifest, RecordDigest};
use super::side::HandoverSide;
use super::Refusal;
use citadel_internal_service_types::{AccountRecordKey, LeaseHolder, RecordGeneration};

fn own_records(cid: u64) -> [AccountRecordKey; 3] {
    [
        AccountRecordKey::Account { cid },
        AccountRecordKey::MailboxKey { cid },
        AccountRecordKey::KeptSession { cid },
    ]
}

impl Manifest {
    /// What `keys` name was removed here, as the writer. Nothing else is stamped: what changed here
    /// besides is still to be weighed (side_take.rs `wrote_since`).
    pub(super) fn ended(&mut self, me: LeaseHolder, keys: &[AccountRecordKey]) {
        let Some(lease) = writing_generation(self.lease, me) else {
            return;
        };
        let given = self.stamps().into_values().map(|stamp| stamp.generation);
        let last = given.filter(|one| one.lease == lease).map(|one| one.seq);
        let seq = last.max().unwrap_or(0) + 1;
        for key in keys {
            self.written(*key, RecordGeneration { lease, seq }, None);
        }
    }
}

impl HandoverSide {
    /// Removes every record of account `cid` this side's ports hold, as importing its removal
    /// does: its account file (with what it received and what was said in it), its mailbox key and
    /// its kept session. The next mirror stamps the removal, so a standby removes it too.
    pub(crate) async fn remove_account(&self, cid: u64) -> Result<(), Refusal> {
        for key in own_records(cid) {
            for port in self.ports.iter().filter(|port| port.owns(key)) {
                let _left = port.write(key, None).await?;
            }
        }
        Ok(())
    }

    /// Account `cid` was removed just now, before another agent's records are weighed: one that has
    /// its number since is newer.
    /// `values` are the page values as they were stamped before that. The account's own went with it,
    /// which is no change a window made: a browser's newer ones are still taken.
    pub(crate) async fn stamp_removal(
        &self,
        cid: u64,
        values: Option<RecordGeneration>,
    ) -> Result<(), Refusal> {
        let now = self.page_values().await?;
        let mut manifest = self.manifest().await?;
        manifest.ended(self.me, &own_records(cid));
        if let (Some(generation), Some(_)) = (values, now) {
            manifest.written(AccountRecordKey::PageValues, generation, now);
        }
        self.save(&manifest).await
    }

    /// Of when the page values are, if nothing changed them here since.
    pub(crate) async fn page_values_as_stamped(&self) -> Result<Option<RecordGeneration>, Refusal> {
        let (now, stamps) = (self.page_values().await?, self.manifest().await?.stamps());
        let stamped = stamps.get(&AccountRecordKey::PageValues);
        Ok(stamped
            .filter(|stamp| stamp.digest == now)
            .map(|stamp| stamp.generation))
    }

    async fn page_values(&self) -> Result<RecordDigest, Refusal> {
        let key = AccountRecordKey::PageValues;
        for port in self.ports.iter().filter(|port| port.owns(key)) {
            if let Some(values) = port.stored().await?.get(&key) {
                return Ok(digest(Some(values)));
            }
        }
        Ok(None)
    }

    /// The records about to be weighed have another account of the number of one that was removed
    /// for a note: it is taken, also from a browser that had it before this agent's last lease.
    pub(crate) async fn makes_way(&self, cid: u64) -> Result<(), Refusal> {
        let mut manifest = self.manifest().await?;
        for key in own_records(cid) {
            manifest.forget(key);
        }
        self.save(&manifest).await
    }
}
