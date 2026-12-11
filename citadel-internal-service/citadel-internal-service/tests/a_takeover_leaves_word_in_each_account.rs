//! The in-page agent takes over from its copy of the accounts and leaves word in each that the
//! copy may be behind (docs/AGENT-HANDOVER.md, "After the last copy"): a real agent's store, on
//! disk, and the place its message layer reads at its next start.

use crate::support;

use citadel_internal_service::kernel::handover::Standby;
use citadel_internal_service::kernel::kept_sessions::MemoryShelf;
use citadel_internal_service_connector::messenger::backend::store_is_behind_key;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{LeaseHolder, WriterLease};
use citadel_sdk::prelude::{AccountManager, BackendType, StackedRatchet};
use std::error::Error;
use std::sync::Arc;
use std::time::Duration;
use support::{open, register, spawn_agent, spawn_server, temp_store, username};

/// The SDK's `backend_kv_store`, where an account's own values are: no peer, and this map.
const VALUES: (u64, &str) = (0, "_INTERNAL_DATA_MAP");

#[tokio::test]
async fn a_takeover_leaves_word_in_each_account() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = format!("localhost:{}", spawn_server().await?);
    let store = temp_store();
    let (agent, node) = spawn_agent(&store).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &server, &username()).await??;

    node.abort();
    tokio::time::sleep(Duration::from_millis(200)).await;

    // The installed agent had the accounts, and its lease ran out.
    let lease = WriterLease {
        holder: LeaseHolder::InstalledAgent,
        generation: 1,
        expires_at_ms: 1,
    };
    std::fs::create_dir_all(store.join("handover"))?;
    let manifest = serde_json::json!({ "lease": lease, "stamps": [] });
    std::fs::write(store.join("handover/handover.json"), manifest.to_string())?;

    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    let standby = Standby::open(backend.clone(), Arc::new(MemoryShelf::default())).await?;
    standby
        .claim_lease(1_000)
        .await
        .map_err(|refused| format!("{refused:?}"))?;

    let accounts =
        AccountManager::<StackedRatchet, StackedRatchet>::new(backend, None, None, None).await?;
    let word = accounts
        .get_persistence_handler()
        .get_byte_map_value(cid, VALUES.0, VALUES.1, &store_is_behind_key(cid))
        .await?;
    let _ = std::fs::remove_dir_all(&store);
    assert_eq!(word, Some(vec![1]));
    Ok(())
}
