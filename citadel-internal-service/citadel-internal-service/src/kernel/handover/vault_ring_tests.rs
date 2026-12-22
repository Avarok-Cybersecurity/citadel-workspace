//! The vault ring between the two agents, over the real vault port and manifest rules: what the
//! browser needs to open an account the installed agent sealed again is the installed agent's key.

use super::*;
use crate::kernel::handover::manifest_store::MemoryManifest;
use crate::kernel::handover::side::tests::{MapPort, TTL};
use crate::kernel::revfs_seed::{MemoryRevfsVault, Vault};
use citadel_internal_service_types::LeaseHolder::{self, InPageAgent, InstalledAgent};
use citadel_internal_service_types::LeaseIntent;

fn vault_side(me: LeaseHolder) -> (HandoverSide, HeldVault) {
    let vault: HeldVault = Arc::new(std::sync::OnceLock::new());
    let _first = vault.set(Vault::new(Arc::new(MemoryRevfsVault::default())));
    let side = HandoverSide {
        me,
        ports: vec![vault_port(vault.clone()), Arc::new(MapPort::default())],
        manifest: Arc::new(MemoryManifest::default()),
    };
    (side, vault)
}

async fn current(vault: &HeldVault) -> [u8; 32] {
    *vault.get().unwrap().keys().await.unwrap().current
}

async fn holds(vault: &HeldVault, key: [u8; 32]) -> bool {
    vault
        .get()
        .unwrap()
        .keys()
        .await
        .unwrap()
        .all()
        .any(|held| *held == key)
}

#[tokio::test]
async fn the_installed_agents_key_reaches_the_browser_with_the_first_mirror() {
    let (browser, browser_vault) = side_and_key(InPageAgent).await;
    let (agent, agent_vault) = side_and_key(InstalledAgent).await;
    browser.claim(1_000, TTL).await.unwrap();

    let handed = browser.export(None, 2_000).await.unwrap();
    let _taken = agent
        .import(handed, LeaseIntent::TakeLease { ttl_ms: TTL }, 2_000)
        .await
        .unwrap();
    assert!(
        holds(&agent_vault, current(&browser_vault).await).await,
        "the agent adopted the browser's key"
    );

    let mirrored = agent.export(Some(TTL), 3_000).await.unwrap();
    let _followed = browser
        .import(mirrored, LeaseIntent::FollowLease, 3_000)
        .await
        .unwrap();
    assert!(
        holds(&browser_vault, current(&agent_vault).await).await,
        "an account the agent seals again under its own key must still open in the browser"
    );
}

#[tokio::test]
async fn the_ring_settles_and_is_not_sent_again_and_again() {
    let (browser, _) = side_and_key(InPageAgent).await;
    let (agent, _) = side_and_key(InstalledAgent).await;
    browser.claim(1_000, TTL).await.unwrap();
    let handed = browser.export(None, 2_000).await.unwrap();
    let _taken = agent
        .import(handed, LeaseIntent::TakeLease { ttl_ms: TTL }, 2_000)
        .await
        .unwrap();

    let first = agent.export(Some(TTL), 3_000).await.unwrap();
    let (_, written) = browser
        .import(first, LeaseIntent::FollowLease, 3_000)
        .await
        .unwrap();
    assert!(written.contains(&AccountRecordKey::RevfsVault));
    let second = agent.export(Some(TTL), 4_000).await.unwrap();
    let (_, written) = browser
        .import(second, LeaseIntent::FollowLease, 4_000)
        .await
        .unwrap();
    assert!(
        !written.contains(&AccountRecordKey::RevfsVault),
        "an unchanged ring is not written again"
    );
}

async fn side_and_key(me: LeaseHolder) -> (HandoverSide, HeldVault) {
    let (side, vault) = vault_side(me);
    let _drawn = vault.get().unwrap().keys().await.unwrap();
    (side, vault)
}
