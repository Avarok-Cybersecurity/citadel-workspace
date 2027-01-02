//! The choice for Citadel's own traffic, as it is saved.

use super::*;
use crate::kernel::conversations::kv::MemoryKv;

fn unsaid() -> VpnSettings {
    VpnSettings {
        enabled: true,
        include_citadel: None,
        ..VpnSettings::unchosen()
    }
}

async fn stored(store: &MemoryKv) -> serde_json::Value {
    let bytes = store.get(VPN_KEY).await.unwrap().unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

/// Control: leave out the write in `load` and the stored value has no such key.
#[tokio::test]
async fn settings_saved_before_there_was_the_choice_are_written_as_not_chosen() {
    let store = MemoryKv::default();
    let mut before = serde_json::to_value(unsaid()).unwrap();
    before.as_object_mut().unwrap().remove("include_citadel");
    let bytes = serde_json::to_vec(&before).unwrap();
    store.set(VPN_KEY, bytes).await.unwrap();

    let read = load(&store).await.unwrap();
    assert!(read.enabled, "every other choice is as it was");
    assert_eq!(read.include_citadel, Some(false));
    assert_eq!(stored(&store).await["include_citadel"], false);
}

/// Control: store what a page sends as it is and the choice is gone.
#[tokio::test]
async fn a_page_that_does_not_know_of_the_choice_leaves_it_as_it_is() {
    let store = MemoryKv::default();
    let chosen = VpnSettings {
        include_citadel: Some(true),
        ..unsaid()
    };
    save(&store, &chosen, &Consents::default()).await.unwrap();
    let saved = save(&store, &unsaid(), &Consents::default()).await.unwrap();
    assert_eq!(saved.include_citadel, Some(true));
    assert_eq!(load(&store).await.unwrap(), chosen);
}
