//! Over a real store: the vault and the file keys are two records, and one goes without the other.

use super::*;
use std::sync::Arc;

fn vault_in(dir: &std::path::Path) -> BrowserVault {
    let io = Arc::new(citadel_user::backend::std_file_io::StdFileIO);
    BrowserVault::within(BrowserRecords::in_store(
        io,
        dir.to_string_lossy().into_owned(),
    ))
}

#[tokio::test]
async fn removing_the_vault_leaves_the_file_keys() {
    let dir = std::env::temp_dir().join(format!("browser-vault-{}", uuid::Uuid::new_v4()));
    // A browser's store makes its folder as it lists it; this one's is a folder like any other.
    std::fs::create_dir_all(&dir).unwrap();
    let vault = vault_in(&dir);
    assert!(vault.load().await.unwrap().is_none());
    vault.save(Zeroizing::new(vec![1; 32])).await.unwrap();
    vault
        .save_file_keys(Zeroizing::new(vec![2; 8]))
        .await
        .unwrap();

    vault.remove().await.unwrap();
    vault.remove().await.unwrap();

    let again = vault_in(&dir);
    assert!(again.load().await.unwrap().is_none());
    let keys = again.load_file_keys().await.unwrap().unwrap();
    assert_eq!(*keys, vec![2; 8]);
    let _ = std::fs::remove_dir_all(dir);
}
