//! A standing is saved before it takes effect, a standing that could not be saved never takes
//! effect, and a saved book is what the next load reads.
//!
//! Control: in `change`, assign the book before `store.save` → the refusing store leaves the
//! standing in place and the second test fails.

use super::*;
use crate::kernel::p2p_kex::standing::IdentityStanding;
use crate::kernel::p2p_kex::MemoryPeerKeyStore;
use async_trait::async_trait;

struct RefusingStore;

#[async_trait]
impl PeerKeyStore for RefusingStore {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        Ok(None)
    }

    async fn save(&self, _: Vec<u8>) -> Result<(), String> {
        Err("disk full".into())
    }
}

fn become_identity(_: Option<&Standing>) -> Result<(Standing, ()), String> {
    Ok((
        Standing::Identity(IdentityStanding::first_device([0xAA; 16])),
        (),
    ))
}

#[tokio::test]
async fn a_saved_standing_is_what_the_next_load_reads() {
    let store: Arc<MemoryPeerKeyStore> = Arc::default();
    let standings = DeviceStandings::load(store.clone()).await.unwrap();
    assert_eq!(standings.get(4), None);
    standings.change(4, become_identity).await.unwrap();
    let reloaded = DeviceStandings::load(store).await.unwrap();
    assert_eq!(reloaded.get(4), standings.get(4));
    assert!(matches!(reloaded.get(4), Some(Standing::Identity(_))));
}

#[tokio::test]
async fn a_standing_that_was_not_saved_does_not_take_effect() {
    let standings = DeviceStandings::load(Arc::new(RefusingStore))
        .await
        .unwrap();
    let refused = standings.change(4, become_identity).await;
    assert_eq!(refused, Err("disk full".to_string()));
    assert_eq!(standings.get(4), None);
}

#[tokio::test]
async fn a_refused_change_saves_nothing() {
    let store: Arc<MemoryPeerKeyStore> = Arc::default();
    let standings = DeviceStandings::load(store.clone()).await.unwrap();
    let refused: Result<(), String> = standings.change(4, |_| Err("no".to_string())).await;
    assert!(refused.is_err());
    assert_eq!(store.load().await.unwrap(), None);
}

#[tokio::test]
async fn an_unreadable_saved_book_is_an_error_not_an_empty_one() {
    let store: Arc<MemoryPeerKeyStore> = Arc::default();
    store.save(b"garbage".to_vec()).await.unwrap();
    assert!(DeviceStandings::load(store).await.is_err());
}

/// Its device sign-in with it, and no other account's.
#[tokio::test]
async fn a_forgotten_standing_is_gone_from_the_next_load() {
    let store: Arc<MemoryPeerKeyStore> = Arc::default();
    let standings = DeviceStandings::load(store.clone()).await.unwrap();
    let standing = Standing::Identity(IdentityStanding::first_device([0xAA; 16]));
    for cid in [4, 5] {
        let secret = DeviceSignInSecret(vec![7]);
        standings
            .enrolled(cid, standing.clone(), secret)
            .await
            .unwrap();
    }
    standings.forget(4).await.unwrap();
    for held in [&standings, &DeviceStandings::load(store).await.unwrap()] {
        assert_eq!((held.get(4), held.sign_in(4)), (None, None));
        assert!(held.get(5).is_some() && held.sign_in(5).is_some());
    }
}

// Handover (docs/AGENT-HANDOVER.md): the book moves between a device's two agents whole.
// Control: in `adopt`, assign the book before `store.save` → the refusing store's test fails;
// skip the decode → the unreadable test fails.

#[tokio::test]
async fn a_handed_over_book_is_what_the_other_agent_reads_and_keeps() {
    let from = DeviceStandings::load(Arc::new(MemoryPeerKeyStore::default()))
        .await
        .unwrap();
    from.change(4, become_identity).await.unwrap();
    let store: Arc<MemoryPeerKeyStore> = Arc::default();
    let to = DeviceStandings::load(store.clone()).await.unwrap();
    to.adopt(&from.encoded().unwrap()).await.unwrap();
    assert_eq!(to.get(4), from.get(4));
    assert_eq!(
        DeviceStandings::load(store).await.unwrap().get(4),
        from.get(4)
    );
}

#[tokio::test]
async fn a_handed_over_book_that_does_not_read_changes_nothing() {
    let store: Arc<MemoryPeerKeyStore> = Arc::default();
    let to = DeviceStandings::load(store.clone()).await.unwrap();
    to.change(4, become_identity).await.unwrap();
    let before = store.load().await.unwrap();
    assert!(to.adopt(b"garbage").await.is_err());
    assert!(matches!(to.get(4), Some(Standing::Identity(_))));
    assert_eq!(store.load().await.unwrap(), before);
}

#[tokio::test]
async fn a_handed_over_book_that_was_not_saved_does_not_take_effect() {
    let from = DeviceStandings::load(Arc::new(MemoryPeerKeyStore::default()))
        .await
        .unwrap();
    from.change(4, become_identity).await.unwrap();
    let to = DeviceStandings::load(Arc::new(RefusingStore))
        .await
        .unwrap();
    assert_eq!(
        to.adopt(&from.encoded().unwrap()).await,
        Err("disk full".to_string())
    );
    assert_eq!(to.get(4), None);
}
