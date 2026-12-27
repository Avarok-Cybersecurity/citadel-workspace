//! The vault and the file keys are two records of a browser's store, and one goes without the other.

use super::*;
use crate::kernel::browser_records::opfs_store::OpfsStore;
use std::sync::Arc;

fn vault_in(store: &Arc<OpfsStore>) -> BrowserVault {
    BrowserVault::within(BrowserRecords::in_store(store.clone(), "agent".into()))
}

#[tokio::test]
async fn removing_the_vault_leaves_the_file_keys() {
    let store = Arc::new(OpfsStore::default());
    let vault = vault_in(&store);
    assert!(vault.load().await.unwrap().is_none());
    vault.save(Zeroizing::new(vec![1; 32])).await.unwrap();
    assert_eq!(*vault.load().await.unwrap().unwrap(), vec![1; 32]);
    vault
        .save_file_keys(Zeroizing::new(vec![2; 8]))
        .await
        .unwrap();

    vault.remove().await.unwrap();
    vault.remove().await.unwrap();

    let again = vault_in(&store);
    assert!(again.load().await.unwrap().is_none());
    let keys = again.load_file_keys().await.unwrap().unwrap();
    assert_eq!(*keys, vec![2; 8]);
}
