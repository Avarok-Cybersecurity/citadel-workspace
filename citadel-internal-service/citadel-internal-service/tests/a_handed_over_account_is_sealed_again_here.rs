//! An account whose roots this device's other agent sealed (kernel/handover) signs in here under
//! the key adopted from that agent, and its roots are sealed again under this agent's own key, so
//! the adopted key is not needed for it again.
//!
//! The vault file is written between restarts to stand for the adoption: this agent's own key
//! first, the other agent's after it (revfs_seed/keyring.rs). The agent that registered the
//! account plays the other agent.
//!
//! Controls (each turns this test red): try only the current key in `account::open` (the sign-in
//! after the adoption is refused); drop the `reseal` call from `session_key` (the last sign-in,
//! with this agent's key alone, is refused).

use crate::support;

use citadel_internal_service_connector::connector::WrappedSink;
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use std::error::Error;
use std::path::{Path, PathBuf};
use support::{
    expect, open, register, sign_in_after_restart, spawn_agent, spawn_server, temp_store, username,
    Stream,
};
use uuid::Uuid;

/// This agent's own vault key: any 32 bytes but the registering agent's.
const OWN_KEY: [u8; 32] = [0x5A; 32];

fn vault_file(store: &Path) -> PathBuf {
    store.join("revfs-vault").join("revfs-vault.key")
}

async fn disconnect(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut Stream,
    cid: u64,
) -> Result<(), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    common::send(sink, InternalServiceRequest::Disconnect { request_id, cid }).await?;
    expect(stream, |response| match response {
        InternalServiceResponse::DisconnectNotification(_) => Some(()),
        _ => None,
    })
    .await
}

/// Starts an agent over `store`, signs `name` in and out, and stops it: whether it signed in.
async fn signs_in(store: &Path, typed: &str, name: &str) -> Result<bool, Box<dyn Error>> {
    let (agent, node) = spawn_agent(store).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let signed_in = sign_in_after_restart(&mut sink, &mut stream, typed, name).await;
    if let Ok(cid) = signed_in {
        disconnect(&mut sink, &mut stream, cid).await?;
    }
    drop((sink, stream));
    node.abort();
    let _ = node.await;
    Ok(signed_in.is_ok())
}

#[tokio::test]
async fn a_handed_over_account_is_sealed_again_under_this_agents_key() -> Result<(), Box<dyn Error>>
{
    common::setup_log();
    let port = spawn_server().await?;
    let store = temp_store();
    let typed = format!("localhost:{port}");
    let name = username();

    let (agent, node) = spawn_agent(&store).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &typed, &name).await??;
    disconnect(&mut sink, &mut stream, cid).await?;
    drop((sink, stream));
    node.abort();
    let _ = node.await;
    let theirs = std::fs::read(vault_file(&store))?;
    assert_eq!(theirs.len(), 32, "the registering agent drew one key");
    assert_ne!(theirs, OWN_KEY);

    std::fs::write(vault_file(&store), OWN_KEY)?;
    assert!(
        !signs_in(&store, &typed, &name).await?,
        "without the other agent's key the account's roots do not open here"
    );

    std::fs::write(vault_file(&store), [&OWN_KEY[..], &theirs].concat())?;
    assert!(
        signs_in(&store, &typed, &name).await?,
        "the adopted key opens the account's roots"
    );

    std::fs::write(vault_file(&store), OWN_KEY)?;
    assert!(
        signs_in(&store, &typed, &name).await?,
        "the sign-in sealed the roots again under this agent's own key"
    );
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
