//! A session's hub: started by its first settings, given later ones at runtime, and dropped when
//! the session ends.

use std::sync::Arc;

use citadel_io::tokio;
use citadel_types::proto::volunteer::{NodeSettings, PeerRelayUse, VolunteerRelayConfig};

use super::hubs::VolunteerHubs;

const SESSION: u64 = 7;

fn settings() -> NodeSettings {
    NodeSettings {
        volunteer: VolunteerRelayConfig::DISABLED,
        use_policy: PeerRelayUse::Never,
        relay_only: false,
    }
}

fn set(hubs: &VolunteerHubs) {
    hubs.set(SESSION, settings(), None, Box::new(drop));
}

async fn local(test: impl std::future::Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}

#[tokio::test]
async fn a_session_has_no_hub_until_the_application_gives_it_settings() {
    local(async {
        let hubs = VolunteerHubs::default();
        let mut slot = hubs.subscribe(SESSION);
        assert!(slot.borrow().is_none());
        set(&hubs);
        slot.changed().await.unwrap();
        assert!(slot.borrow().is_some());
    })
    .await
}

#[tokio::test]
async fn later_settings_go_to_the_running_hub() {
    local(async {
        let hubs = VolunteerHubs::default();
        set(&hubs);
        let first = hubs.subscribe(SESSION).borrow().clone().unwrap();
        set(&hubs);
        let now = hubs.subscribe(SESSION).borrow().clone().unwrap();
        assert!(Arc::ptr_eq(&first, &now), "one driver per session");
    })
    .await
}

#[tokio::test]
async fn a_session_that_ends_lets_go_of_its_hub() {
    local(async {
        let hubs = VolunteerHubs::default();
        set(&hubs);
        let mut slot = hubs.subscribe(SESSION);
        hubs.remove(SESSION);
        slot.changed().await.unwrap();
        assert!(slot.borrow().is_none());
        assert!(hubs.subscribe(SESSION).borrow().is_none());
    })
    .await
}
