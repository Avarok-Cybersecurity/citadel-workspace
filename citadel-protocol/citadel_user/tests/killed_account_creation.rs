//! An account's record store exists before the account's first write lands in it: its slot files
//! are created, then the store's header, then the frame holding the account. A process killed in
//! between (power loss, force-quit, an update replacing the agent) leaves a store that holds no
//! account. The next start took it for an account and failed to rebuild one from nothing
//! ("missing field `inner`"), which ended the start, and with it every other account: the agent
//! exited at launch, every launch. Such a store is now what it is, an account never saved: its
//! files go, and the account is absent, as it was before the save. A store that holds account
//! records which do not make an account (never the result of a kill: a frame lands whole or not
//! at all) is set aside with its bytes kept, and reported; the start goes on, and an account
//! whose previous copy is still kept runs on that copy.
//!
//! Controls (each makes a test here fail): the source as it was (`from_records(..)?` for every
//! opened store in `migrate.rs::load_one`) → all three; drop the empty-store branch of
//! `load_stored` only → the kill test; skip the set-aside → the other two.
#[path = "common/hooked_slots.rs"]
mod hooked_slots;
#[path = "common/migration_support.rs"]
mod migration_support;
#[path = "common/server_accounts.rs"]
mod server_accounts;

use citadel_io::tokio;
use citadel_kv::{Batch, CompactionPolicy, FileSlot, Purge, Store};
use citadel_user::auth::DeclaredAuthenticationMode;
use citadel_user::backend::std_file_io::StdFileIO;
use citadel_user::backend::BackendConnection;
use citadel_user::prelude::{ClientNetworkAccount, ConnectionInfo};
use migration_support::{connect, files_with, legacy_home, values, Budget, Crashing};
use server_accounts::{cheap_argon, file_backend, fresh_dir, Manager};
use std::path::{Path, PathBuf};
use std::sync::Arc;

type Account = ClientNetworkAccount<
    citadel_crypt::ratchets::stacked::StackedRatchet,
    citadel_crypt::ratchets::stacked::StackedRatchet,
>;

/// An account of this device, as the account manager makes the node's own (CID 0) one.
async fn an_account(cid: u64) -> Account {
    let auth = DeclaredAuthenticationMode::Transient {
        username: format!("killed-{cid}"),
        full_name: String::new(),
    };
    // Recorded with the account; nothing binds or dials it.
    let conn = ConnectionInfo::new("127.0.0.1:1").unwrap();
    Account::new_from_network_personal(cid, None, auth, conn)
        .await
        .unwrap()
}

/// A start of the account manager on `dir`, as the agent starts: it loads every account, then
/// makes the node's own account if it is absent.
async fn start(dir: &Path, what: &str) -> Manager {
    Manager::new(file_backend(dir), Some(cheap_argon()), None, None)
        .await
        .unwrap_or_else(|err| panic!("{what}: the start failed: {err}"))
}

fn personal(dir: &Path) -> PathBuf {
    dir.join("accounts").join("personal")
}

/// The slot files set aside in `dir` (`<cid>.ckvN.unreadable…`).
fn set_aside_under(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.to_string_lossy().contains(".unreadable"))
        .collect()
}

fn store_files(dir: &Path, cid: u64) -> Vec<PathBuf> {
    ["ckv0", "ckv1"]
        .iter()
        .flat_map(|ext| files_with(dir, ext))
        .filter(|path| path.file_stem().and_then(|s| s.to_str()) == Some(&cid.to_string()))
        .collect()
}

/// Saves a new account `cid` on a disk that dies at its `n`th write, then starts twice cleanly;
/// returns whether the disk died.
async fn kill_first_save_at(cid: u64, n: usize) -> bool {
    let dir = fresh_dir(&format!("killed_creation_{cid}_{n}"));
    let budget = Budget::new(n);
    {
        let first = connect(&dir, Arc::new(Crashing::new(budget.clone())))
            .await
            .unwrap();
        let _cut_short = first.save_cnac(&an_account(cid).await).await;
    }
    let crashed = budget.crashed();
    for again in 0..2 {
        let what = format!("account {cid} killed at write {n}, start {again}");
        let mgr = start(&dir, &what).await;
        let held = mgr.get_persistence_handler().cid_is_registered(cid).await;
        let held = held.unwrap();
        assert!(held || crashed, "{what}: a save that returned is gone");
        assert!(
            held || store_files(&dir, cid).is_empty(),
            "{what}: the files of a store holding no account stay"
        );
        let set_aside = set_aside_under(&personal(&dir));
        assert!(
            set_aside.is_empty(),
            "{what}: an account never saved was taken for an unreadable one: {set_aside:?}"
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
    crashed
}

#[tokio::test]
async fn a_kill_at_any_step_of_an_account_s_first_save_leaves_a_home_that_starts() {
    // 0: the node's own account, which every start makes when absent; 42: any other account.
    for cid in [0, 42] {
        let mut points = 0;
        while kill_first_save_at(cid, points + 1).await {
            points += 1;
        }
        eprintln!("account {cid}: {points} kill points");
        assert!(
            points >= 4,
            "account {cid}: the kills reached {points} steps"
        );
    }
}

/// Writes a store at `stem` holding `records`, as a store this crate did not write might.
fn write_store(stem: &Path, records: &[(Vec<u8>, &[u8])]) {
    let slots = ["ckv0", "ckv1"].map(|ext| FileSlot::open(stem.with_extension(ext)).unwrap());
    let policy = CompactionPolicy {
        min_bytes: 1 << 20,
        waste_num: 1,
        waste_den: 2,
        snapshot_frame_bytes: 256 << 10,
        purge: Purge::Nothing,
    };
    let (mut store, _) = Store::open(slots, policy).unwrap();
    let mut batch = Batch::new();
    for (key, value) in records {
        let _ = batch.put(key.clone(), value.to_vec());
    }
    store.commit(&batch).unwrap();
}

/// An account record no account type has: namespace 1 (the account's), one segment, closed.
fn a_record_of_no_field() -> Vec<u8> {
    let mut key = vec![1];
    key.extend_from_slice(b"no such field");
    key.extend_from_slice(&[0, 1]);
    key
}

#[tokio::test]
async fn a_store_holding_records_that_make_no_account_is_set_aside_and_the_start_goes_on() {
    let dir = fresh_dir("unreadable_store");
    std::fs::create_dir_all(personal(&dir)).unwrap();
    let stem = personal(&dir).join("42");
    write_store(&stem, &[(a_record_of_no_field(), b"kept bytes")]);
    let slot0 = std::fs::read(stem.with_extension("ckv0")).unwrap();

    for again in 0..2 {
        let mgr = start(&dir, &format!("start {again}")).await;
        let handler = mgr.get_persistence_handler();
        assert!(!handler.cid_is_registered(42).await.unwrap());
        assert_eq!(handler.accounts_not_loaded().await.unwrap(), [42]);
        assert!(handler.cid_is_registered(0).await.unwrap());
    }
    assert!(
        store_files(&dir, 42).is_empty(),
        "the store is still in use"
    );
    let kept = set_aside_under(&personal(&dir));
    assert_eq!(
        kept.len(),
        1,
        "set aside once, the empty slot not: {kept:?}"
    );
    assert!(kept[0].to_string_lossy().ends_with("42.ckv0.unreadable"));
    assert_eq!(
        std::fs::read(&kept[0]).unwrap(),
        slot0,
        "the bytes are kept"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_migrated_store_that_makes_no_account_runs_on_the_copy_still_kept() {
    let (dir, cid, expected) = legacy_home("unreadable_migrated").await;
    drop(connect(&dir, Arc::new(StdFileIO)).await.unwrap());
    let stem = files_with(&dir, "hca")
        .into_iter()
        .find(|path| path.file_stem().and_then(|s| s.to_str()) == Some(&cid.to_string()))
        .unwrap()
        .with_extension("");
    for ext in ["ckv0", "ckv1"] {
        std::fs::remove_file(stem.with_extension(ext)).unwrap();
    }
    let mut migrated = vec![0];
    migrated.extend_from_slice(b"migrated-from-whole-account-file");
    migrated.extend_from_slice(&[0, 1]);
    write_store(&stem, &[(migrated, &[1]), (a_record_of_no_field(), b"x")]);

    let backend = connect(&dir, Arc::new(StdFileIO)).await.unwrap();
    let kept = backend.accounts_kept_on_whole_files();
    assert!(kept.iter().any(|(kept, _)| *kept == cid), "{kept:?}");
    assert_eq!(values(&backend, cid).await, expected);
    drop(backend);
    let again = connect(&dir, Arc::new(StdFileIO)).await.unwrap();
    assert!(again.accounts_kept_on_whole_files().is_empty());
    assert_eq!(values(&again, cid).await, expected);
    let _ = std::fs::remove_dir_all(&dir);
}
