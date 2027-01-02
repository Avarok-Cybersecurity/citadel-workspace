//! A member's node whose file says `records = "workspace"` goes by the workspace's setting (docs/
//! plans/vpn/19-connection-records.md §19.5), end to end: the production server, and the node's
//! agent started with its file. What the admin reads of it is what the node says itself.
//!
//! Controls: leave `workspace_records` out of the server's `Hello`, or out of `advertised_watch`
//! -> the node never says it. Let every file follow -> the node with its own setting changes.
#![cfg(all(feature = "vpn", unix))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service_test_common::stored_agent::{register_from_store, stored_agent};
use citadel_sdk::vpn::exit_config::RecordsDefault;
use citadel_workspace_types::workspace_vpn::VpnServerRecords;
use common::production_server::{sign_in_dir, test_identity_toml};
use common::production_server_process::ServerProcess;
use std::path::Path;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::admin::{admin, ask, Ask};
use vpn_workspace_exit_support::*;

const ADMIN: &str = common::test_user!("olive2k");
const FOLLOWS: &str = common::test_user!("xena2k");
const ITS_OWN: &str = common::test_user!("yuri2k");

#[tokio::test(flavor = "multi_thread")]
async fn a_node_that_follows_keeps_what_the_admin_sets_and_another_its_own() {
    citadel_logging::setup_log();
    let binary = Path::new(env!("CARGO_BIN_EXE_citadel-workspace-server-kernel"));
    let identity = test_identity_toml(&sign_in_dir());
    let server = ServerProcess::start(binary, "allow_first_connect_admin = true\n", &identity);
    let asks = admin(server.addr, ADMIN).await;
    let mut nodes = Vec::new();
    for (name, default) in [
        (FOLLOWS, RecordsDefault::Workspace),
        (ITS_OWN, RecordsDefault::Off),
    ] {
        let store = tempfile::tempdir().unwrap();
        register_from_store(store.path(), server.addr, name, password(name))
            .await
            .unwrap();
        let mut file = exit_file(server.addr, name, MemoryEgress::default());
        file.startup.exit.as_mut().unwrap().records.default = default;
        let started = stored_agent(store.path(), |s| s.with_vpn_startup(file));
        let (_, agent, running) = started.await.unwrap();
        let cid = timeout(WITHIN, session_of(&agent, name)).await.unwrap();
        ask(&asks, Ask::Keeps(cid, VpnServerRecords::Counts)).await;
        nodes.push((cid, agent, running, store));
    }
    let (follows, its_own) = (nodes[0].0, nodes[1].0);
    for on in [true, false] {
        ask(&asks, Ask::Records(on)).await;
        let kept = match on {
            true => VpnServerRecords::Connections { days: 30 },
            false => VpnServerRecords::Counts,
        };
        ask(&asks, Ask::Keeps(follows, kept)).await;
        ask(&asks, Ask::Keeps(its_own, VpnServerRecords::Counts)).await;
    }
}
