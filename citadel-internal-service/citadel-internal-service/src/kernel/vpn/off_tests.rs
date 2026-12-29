use super::*;
use futures::future::BoxFuture;

use crate::kernel::conversations::kv::{ConversationKv, KvResult, MemoryKv};
use crate::kernel::vpn::consents::Consents;
use crate::kernel::vpn::store::{save, turn_off, OffThere, VPN_KEY};

/// As the agent's own store on a full disk: what it could not write it still reads back.
#[derive(Default)]
struct FullDisk {
    memory: MemoryKv,
    disk: MemoryKv,
    full: std::sync::atomic::AtomicBool,
}

impl FullDisk {
    fn is_full(&self, full: bool) {
        self.full.store(full, std::sync::atomic::Ordering::Relaxed);
    }
}

impl ConversationKv for FullDisk {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>> {
        self.memory.get(key)
    }
    fn set<'a>(&'a self, key: &'a str, value: Vec<u8>) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move {
            self.memory.set(key, value.clone()).await?;
            match self.full.load(std::sync::atomic::Ordering::Relaxed) {
                true => Err("no space left".into()),
                false => self.disk.set(key, value).await,
            }
        })
    }
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move {
            self.memory.delete(key).await?;
            self.disk.delete(key).await
        })
    }
    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>> {
        self.memory.keys()
    }
}

async fn on_disk(store: &FullDisk) -> bool {
    let bytes = store.disk.get(VPN_KEY).await.unwrap().expect("saved once");
    serde_json::from_slice::<VpnSettings>(&bytes)
        .unwrap()
        .enabled
}

#[tokio::test]
async fn an_off_that_was_not_written_is_written_once_it_can_be() {
    let store = FullDisk::default();
    let on = VpnSettings {
        enabled: true,
        ..VpnSettings::unchosen()
    };
    save(&store, &on, &Consents::default()).await.unwrap();
    store.is_full(true);
    assert!(turn_off(&store, OffThere::IsSaved).await.is_err());
    let again = turn_off(&store, OffThere::MayNotBeSaved).await;
    assert!(again.is_err(), "still full");
    store.is_full(false);
    turn_off(&store, OffThere::MayNotBeSaved).await.unwrap();
    assert!(!on_disk(&store).await, "a restart reads what is on disk");
}

#[test]
fn a_turn_off_lasts_only_with_a_note_on_disk() {
    assert_eq!(lasts(true), Lasts::WithTheHelper);
    assert_eq!(lasts(false), Lasts::WhileThisAgentRuns);
}

#[test]
fn what_is_not_saved_is_each_accounts_own_until_it_is() {
    let unsaved = Unsaved::default();
    unsaved.note(1, Lasts::WhileThisAgentRuns);
    unsaved.note(1, Lasts::WithTheHelper);
    unsaved.note(2, Lasts::WhileThisAgentRuns);
    assert_eq!(unsaved.of(1), Some(Lasts::WithTheHelper));
    unsaved.forget(1);
    assert_eq!(unsaved.of(1), None);
    assert_eq!(unsaved.of(2), Some(Lasts::WhileThisAgentRuns));
}
