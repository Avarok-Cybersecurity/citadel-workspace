//! A record of an account this store does not have is put in as a new one: never over an account
//! that came in the meantime, nor over one whose files are here and could not be loaded.
#[path = "common/server_accounts.rs"]
mod server_accounts;

use citadel_io::tokio;
use citadel_user::backend::BackendType;
use server_accounts::{cheap_argon, file_backend, fresh_dir, manager, register};

async fn record_of(name: &str) -> (u64, Vec<u8>) {
    let from = manager(BackendType::InMemory, cheap_argon()).await;
    let (cid, _) = register(&from, name, "password123").await;
    let record = from.get_persistence_handler().stored_account_record(cid);
    (cid, record.await.unwrap().unwrap())
}

#[tokio::test]
async fn of_two_inserted_at_once_one_whole_account_stays() {
    let dir = fresh_dir("insert_twice");
    for backend in [BackendType::InMemory, file_backend(&dir)] {
        let (cid, record) = record_of("twice").await;
        let to = manager(backend, cheap_argon()).await;
        let store = to.get_persistence_handler();
        let (one, two) = tokio::join!(
            store.insert_account_record(record.clone()),
            store.insert_account_record(record)
        );
        assert_eq!(one.is_ok() as u8 + two.is_ok() as u8, 1);
        let before = store.stored_account_record(cid).await.unwrap().unwrap();
        let (_, again) = record_of("twice").await;
        assert!(store.insert_account_record(again).await.is_err());
        let after = store.stored_account_record(cid).await.unwrap().unwrap();
        assert_eq!(after, before, "the account that is here is as it was");
    }
    let _gone = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn an_account_whose_files_do_not_load_is_named_and_not_replaced() {
    let dir = fresh_dir("insert_damaged");
    let backend = file_backend(&dir);
    let first = manager(backend.clone(), cheap_argon()).await;
    let (cid, _) = register(&first, "damaged", "password123").await;
    drop(first);
    let damaged = damage(std::path::Path::new(&dir), cid);
    assert!(damaged > 0, "the account has files to damage");

    // The second start finds what the first one set aside.
    for _start in 0..2 {
        let again = manager(backend.clone(), cheap_argon()).await;
        let store = again.get_persistence_handler();
        assert!(!store.cid_is_registered(cid).await.unwrap());
        assert_eq!(store.accounts_not_loaded().await.unwrap(), [cid]);
        let (_, record) = record_of("damaged").await;
        assert!(store.insert_account_record(record).await.is_err());
    }
    let _gone = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_damaged_account_is_mended_with_its_files_kept() {
    let dir = fresh_dir("mend_damaged");
    let backend = file_backend(&dir);
    let first = manager(backend.clone(), cheap_argon()).await;
    let (cid, _) = register(&first, "mended", "password123").await;
    drop(first);
    let damaged = damage(std::path::Path::new(&dir), cid);
    let (_, record) = record_of("mended").await;

    let again = manager(backend.clone(), cheap_argon()).await;
    let store = again.get_persistence_handler();
    assert_eq!(
        store.mend_account_record(record.clone()).await.unwrap(),
        cid
    );
    assert!(store.accounts_not_loaded().await.unwrap().is_empty());
    assert_eq!(set_aside(std::path::Path::new(&dir), cid), damaged);
    assert!(store.mend_account_record(record).await.is_err(), "held now");
    drop(again);

    let later = manager(backend, cheap_argon()).await;
    let store = later.get_persistence_handler();
    assert!(store.cid_is_registered(cid).await.unwrap());
    assert!(store.accounts_not_loaded().await.unwrap().is_empty());
    let _gone = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[tokio::test]
async fn a_damaged_account_whose_files_do_not_read_is_left_alone() {
    let dir = fresh_dir("mend_unread");
    let backend = file_backend(&dir);
    let first = manager(backend.clone(), cheap_argon()).await;
    let (cid, _) = register(&first, "unread", "password123").await;
    drop(first);
    let _damaged = damage(std::path::Path::new(&dir), cid);
    let again = manager(backend, cheap_argon()).await;
    let store = again.get_persistence_handler();
    // Directories where the account's files were: they are there, and do not read.
    for file in every_file(std::path::Path::new(&dir), cid) {
        let place = file.to_string_lossy().replace(".unreadable", "");
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir(&place).unwrap();
    }
    let (_, record) = record_of("unread").await;
    assert!(store.mend_account_record(record).await.is_err());
    assert!(!store.cid_is_registered(cid).await.unwrap());
    let _gone = std::fs::remove_dir_all(&dir);
}

fn every_file(dir: &std::path::Path, cid: u64) -> Vec<std::path::PathBuf> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        if path.is_dir() {
            found.extend(every_file(&path, cid));
        } else if name.starts_with(&format!("{cid}.")) {
            found.push(path);
        }
    }
    found
}

/// How many files of `cid` below `dir` are set aside with the bytes `damage` wrote.
fn set_aside(dir: &std::path::Path, cid: u64) -> usize {
    let mut count = 0;
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            count += set_aside(&path, cid);
            continue;
        }
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let kept = name.starts_with(&format!("{cid}.")) && name.contains(".unreadable");
        count += usize::from(kept && std::fs::read(&path).unwrap() == vec![0xAA; 4096]);
    }
    count
}

/// Overwrites every file named after `cid` below `dir`, and says how many.
fn damage(dir: &std::path::Path, cid: u64) -> usize {
    let mut count = 0;
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            count += damage(&path, cid);
        } else if path.file_stem().and_then(|stem| stem.to_str()) == Some(&cid.to_string()) {
            std::fs::write(&path, vec![0xAA; 4096]).unwrap();
            count += 1;
        }
    }
    count
}
