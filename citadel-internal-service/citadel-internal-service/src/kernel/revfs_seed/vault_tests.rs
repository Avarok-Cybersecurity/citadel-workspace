//! The vault's keys: drawn once, kept privately, and added to.

use super::*;

#[tokio::test]
async fn the_key_is_drawn_once_and_then_reloaded() {
    let store: Arc<dyn RevfsVaultStore> = Arc::new(MemoryRevfsVault::default());
    let first = Vault::new(store.clone()).keys().await.unwrap();
    let again = Vault::new(store).keys().await.unwrap();
    assert_eq!(
        *first.current, *again.current,
        "a restarted agent must open the roots it sealed"
    );
}

#[tokio::test]
async fn the_file_vault_is_private_and_survives_a_restart() {
    let dir = std::env::temp_dir().join(format!("revfs-vault-{}", uuid::Uuid::new_v4()));
    let first = Vault::new(Arc::new(FsRevfsVault::new(dir.clone())))
        .keys()
        .await
        .unwrap();
    let again = Vault::new(Arc::new(FsRevfsVault::new(dir.clone())))
        .keys()
        .await
        .unwrap();
    assert_eq!(*first.current, *again.current);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(dir.join(crate::kernel::revfs_seed::VAULT))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(
            mode & 0o077,
            0,
            "the vault key is readable by others: {mode:o}"
        );
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn a_stored_key_of_the_wrong_length_is_refused() {
    let store = Arc::new(MemoryRevfsVault::default());
    store.save(Zeroizing::new(vec![1; 16])).await.unwrap();
    assert!(Vault::new(store).keys().await.is_err());
}

#[tokio::test]
async fn adopting_another_agents_keys_adds_them_after_this_agents_own() {
    let store: Arc<dyn RevfsVaultStore> = Arc::new(MemoryRevfsVault::default());
    let vault = Vault::new(store.clone());
    let own = vault.keys().await.unwrap();
    let theirs = VaultKeys::of(Zeroizing::new([9; VAULT_KEY_LEN]));
    vault.adopt(&theirs.encode()).await.unwrap();
    let held = vault.keys().await.unwrap();
    assert_eq!(
        *held.current, *own.current,
        "this agent's current key stays current"
    );
    assert!(held.all().any(|key| *key == [9; VAULT_KEY_LEN]));
    let reloaded = Vault::new(store).keys().await.unwrap();
    assert_eq!(
        reloaded.encode().to_vec(),
        held.encode().to_vec(),
        "the union is stored"
    );
}

#[tokio::test]
async fn an_agent_with_no_key_takes_the_incoming_keys_as_they_are() {
    let vault = Vault::new(Arc::new(MemoryRevfsVault::default()));
    let theirs = VaultKeys::of(Zeroizing::new([9; VAULT_KEY_LEN]));
    vault.adopt(&theirs.encode()).await.unwrap();
    assert_eq!(*vault.keys().await.unwrap().current, [9; VAULT_KEY_LEN]);
    assert!(vault.adopt(&[1; 16]).await.is_err(), "not whole keys");
}
