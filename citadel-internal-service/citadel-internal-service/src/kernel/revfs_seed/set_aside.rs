//! The sealed roots no key of this agent opened when others took their place: every one of them, as
//! it was sealed, since the key of any may come back with a browser's vault.

use super::records::{Entry, SeedRecords};

pub(super) async fn all(records: &dyn SeedRecords, cid: u64) -> Result<Vec<Vec<u8>>, String> {
    match records.load(cid, Entry::Shut).await? {
        Some(list) => bincode2::deserialize(&list)
            .map_err(|err| format!("the roots set aside for account {cid} are malformed: {err}")),
        None => Ok(Vec::new()),
    }
}

pub(super) async fn add(
    records: &dyn SeedRecords,
    cid: u64,
    sealed: Vec<u8>,
) -> Result<(), String> {
    let mut list = all(records, cid).await?;
    if list.contains(&sealed) {
        return Ok(());
    }
    list.push(sealed);
    let list = bincode2::serialize(&list).map_err(|err| err.to_string())?;
    records.store(cid, Entry::Shut, list).await
}

#[cfg(test)]
#[path = "set_aside_tests.rs"]
mod tests;
