//! Wherever a renewal stops, every account's roots still open, and they stay the same roots: the
//! recovery phrase the person holds goes on being the account's.
//!
//! Power loss is modelled, not caused: the vault's write is durable once it returned
//! (private_file.rs syncs file and folder; on Windows the folder's part is not proved), while an
//! account's write may or may not have reached the disk, so every combination is tried.

use super::super::account::{adopt, load, Adopt, Entry};
use super::super::keyring::VaultKeys;
use super::super::vault::RevfsVaultStore;
use super::*;
use async_trait::async_trait;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use zeroize::Zeroizing;

const ACCOUNTS: [u64; 3] = [7, 8, 9];
const OLD: u8 = 4;

/// A record, and the bytes it had.
type Written = ((u64, Entry), Vec<u8>);

#[derive(Default)]
struct Disk {
    vault: Mutex<Option<Vec<u8>>>,
    records: Mutex<HashMap<(u64, Entry), Vec<u8>>>,
    /// Account writes since the start: what a power loss may take back, with the form before.
    unsynced: Mutex<Vec<Written>>,
    writes_left: Mutex<Option<usize>>,
}

impl Disk {
    fn write(&self) -> Result<(), String> {
        match self.writes_left.lock().as_mut() {
            Some(0) => Err("stopped".into()),
            Some(left) => {
                *left -= 1;
                Ok(())
            }
            None => Ok(()),
        }
    }
}

struct OnDisk(Arc<Disk>);

#[async_trait]
impl RevfsVaultStore for OnDisk {
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Ok(self.0.vault.lock().clone().map(Zeroizing::new))
    }
    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String> {
        self.0.write()?;
        *self.0.vault.lock() = Some(key.to_vec());
        Ok(())
    }
    async fn remove(&self) -> Result<(), String> {
        Err("a renewal removes no vault".into())
    }
    async fn load_file_keys(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Ok(None)
    }
    async fn save_file_keys(&self, _keys: Zeroizing<Vec<u8>>) -> Result<(), String> {
        Err("a renewal changes no file key".into())
    }
}

#[async_trait]
impl SeedRecords for OnDisk {
    async fn load(&self, cid: u64, entry: Entry) -> Result<Option<Vec<u8>>, String> {
        Ok(self.0.records.lock().get(&(cid, entry)).cloned())
    }
    async fn store(&self, cid: u64, entry: Entry, sealed: Vec<u8>) -> Result<(), String> {
        self.0.write()?;
        if let Some(before) = self.0.records.lock().insert((cid, entry), sealed) {
            self.0.unsynced.lock().push(((cid, entry), before));
        }
        Ok(())
    }
}

fn seed(cid: u64) -> [u8; 32] {
    [cid as u8 + 100; 32]
}

async fn prepared() -> Arc<Disk> {
    let disk = Arc::new(Disk::default());
    let old = VaultKeys::of(Zeroizing::new([OLD; 32]));
    *disk.vault.lock() = Some(old.encode().to_vec());
    for cid in ACCOUNTS {
        adopt(&OnDisk(disk.clone()), &old, cid, &seed(cid), Adopt::Replace)
            .await
            .unwrap();
    }
    disk
}

async fn run(disk: &Arc<Disk>) -> Result<Unopened, String> {
    let vault = Vault::new(Arc::new(OnDisk(disk.clone())));
    renew_and_reseal(&vault, &OnDisk(disk.clone()), &ACCOUNTS).await
}

/// A started agent reads the vault from the disk.
async fn every_account_opens(disk: &Arc<Disk>, when: &str) {
    let keys = Vault::new(Arc::new(OnDisk(disk.clone()))).keys().await;
    let keys = keys.unwrap();
    for cid in ACCOUNTS {
        let roots = load(&OnDisk(disk.clone()), &keys, cid).await;
        let roots = roots.unwrap_or_else(|why| panic!("{when}: {why}")).unwrap();
        assert_eq!(*roots.current, seed(cid), "{when}: another root");
    }
}

#[tokio::test]
async fn every_account_ends_under_a_key_that_never_left() {
    let disk = prepared().await;
    assert!(run(&disk).await.unwrap().is_empty());
    let old = VaultKeys::of(Zeroizing::new([OLD; 32]));
    for cid in ACCOUNTS {
        assert!(
            load(&OnDisk(disk.clone()), &old, cid).await.is_err(),
            "the key a browser may hold still opens account {cid}"
        );
    }
    every_account_opens(&disk, "after").await;
}

#[tokio::test]
async fn stopped_at_any_write_with_any_unsynced_write_lost_every_account_still_opens() {
    let writes = 1 + 2 * ACCOUNTS.len();
    for stop in 0..=writes {
        for lost in 0..1u32 << (2 * ACCOUNTS.len()) {
            let disk = prepared().await;
            disk.unsynced.lock().clear();
            *disk.writes_left.lock() = Some(stop);
            let _stopped = run(&disk).await;
            *disk.writes_left.lock() = None;
            for (at, (at_entry, before)) in disk.unsynced.lock().drain(..).enumerate() {
                if lost & 1 << at != 0 {
                    disk.records.lock().insert(at_entry, before);
                }
            }
            let when = format!("stopped after {stop} write(s), losing {lost:06b}");
            every_account_opens(&disk, &when).await;
            assert!(run(&disk).await.unwrap().is_empty(), "{when}: run again");
            every_account_opens(&disk, &format!("{when}, then run again")).await;
        }
    }
}

#[tokio::test]
async fn one_damaged_account_is_named_and_left_as_it_is() {
    let disk = prepared().await;
    disk.records.lock().insert((8, Entry::Roots), vec![1, 2, 3]);
    let unopened = run(&disk).await.unwrap();
    assert_eq!(unopened.keys().copied().collect::<Vec<_>>(), [8]);
    assert_eq!(disk.records.lock()[&(8, Entry::Roots)], [1, 2, 3]);
    let old = VaultKeys::of(Zeroizing::new([OLD; 32]));
    assert!(load(&OnDisk(disk.clone()), &old, 9).await.is_err());
}

#[tokio::test]
async fn at_the_start_each_account_gets_its_second_entry_and_no_vault_is_drawn() {
    let disk = prepared().await;
    disk.records
        .lock()
        .retain(|(_, entry), _| *entry == Entry::Roots);
    let vault = Vault::new(Arc::new(OnDisk(disk.clone())));
    let records = OnDisk(disk.clone());
    let unopened = hold_every_root(&vault, &records, &ACCOUNTS).await.unwrap();
    assert!(unopened.is_empty());
    for cid in ACCOUNTS {
        assert!(disk.records.lock().contains_key(&(cid, Entry::Every)));
    }

    let none = Arc::new(Disk::default());
    let vault = Vault::new(Arc::new(OnDisk(none.clone())));
    let _nothing = hold_every_root(&vault, &OnDisk(none.clone()), &[]).await;
    assert!(none.vault.lock().is_none());
}
