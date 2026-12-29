//! Nodes that use an exit and are one at once (docs/plans/vpn/07-exit.md §7.12), end to end: the
//! production server as its own process, each node an agent with an unattended start-up file, its
//! helper the shipped service over a recorded machine, its egress in memory.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`).
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::vpn_startup::Peers;
use citadel_internal_service::{AGENT_SUPERVISOR, SERVER_RECONNECT};
use citadel_internal_service_test_common::stored_agent::{
    register_from_store, stored_agent_reconnecting, StoredAgent,
};
use citadel_internal_service_types::vpn::{VpnState, VpnStopReason};
use common::production_server::{sign_in_dir, test_identity_toml};
use common::production_server_process::ServerProcess;
use std::path::Path;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::member_machine::{helper, Helper, Watch};
use vpn_workspace_exit_support::outage::{client_of, leaves_by_the_exit};
use vpn_workspace_exit_support::{exit_file, password, session_of, MemoryEgress};

const LOOPS: VpnState = VpnState::Stopped(VpnStopReason::WouldLoop);
const RESTATE: u64 = 1;

/// What a node's file says: the exit it uses, and whom it is an exit for.
#[derive(Clone, Copy)]
struct Says {
    name: &'static str,
    uses: Option<&'static str>,
    serves: &'static [&'static str],
}

struct Node {
    agent: StoredAgent,
    cid: u64,
    helper: Helper,
    egress: MemoryEgress,
}

impl Node {
    fn watch(&self) -> Watch {
        let machine = self.helper.machine.clone();
        Watch::start(self.agent.clone(), self.cid, machine)
    }
}

struct Network {
    server: ServerProcess,
    stores: tempfile::TempDir,
    _data: tempfile::TempDir,
}

impl Network {
    /// The server, every named account registered with it and none running.
    async fn of(names: &[&'static str]) -> Self {
        let binary = Path::new(env!("CARGO_BIN_EXE_citadel-workspace-server-kernel"));
        let identity = test_identity_toml(&sign_in_dir());
        let data = tempfile::tempdir().unwrap();
        let server = ServerProcess::start_kept(binary, data.path(), "", &identity);
        let stores = tempfile::tempdir().unwrap();
        for name in names {
            let store = stores.path().join(name);
            register_from_store(&store, server.addr, name, password(name))
                .await
                .unwrap();
        }
        Self {
            server,
            stores,
            _data: data,
        }
    }

    async fn runs(&self, says: Says) -> Node {
        let (helper, egress) = (helper(), MemoryEgress::default());
        let mut file = exit_file(self.server.addr, says.name, RESTATE, egress.clone());
        file.startup.peers = Peers::Named(says.serves.iter().map(|s| s.to_string()).collect());
        if says.serves.is_empty() {
            file.startup.exit = None;
        }
        let socket = helper.socket.clone();
        file.startup.client = says.uses.map(|exit| client_of(exit, socket.clone()));
        let configure = |agent: StoredAgent| {
            agent
                .with_supervisor(AGENT_SUPERVISOR)
                .with_vpn_startup(file)
                .with_vpn_helper(socket)
        };
        let store = self.stores.path().join(says.name);
        let started = stored_agent_reconnecting(&store, SERVER_RECONNECT, configure);
        let (_, agent, _running) = started.await.unwrap();
        let cid = timeout(WITHIN, session_of(&agent, says.name))
            .await
            .expect("signed in");
        Node {
            agent,
            cid,
            helper,
            egress,
        }
    }
}

fn is(state: VpnState) -> impl Fn(&[VpnState]) -> bool {
    move |seen| seen.last() == Some(&state)
}

/// The middle node's own traffic leaves by the far exit while its peer's leaves by the middle one.
///
/// Control: start no exit when the file has a `[client]` too (unattended/mod.rs) -> the near
/// node's tunnel never connects.
#[tokio::test(flavor = "multi_thread")]
async fn node_uses_and_offers_at_once() {
    const FAR: &str = common::test_user!("fara7u");
    const MIDDLE: &str = common::test_user!("mids7u");
    const NEAR: &str = common::test_user!("nera7u");
    citadel_logging::setup_log();
    let network = Network::of(&[FAR, MIDDLE, NEAR]).await;
    let node = |name, uses, serves| network.runs(Says { name, uses, serves });
    let far = node(FAR, None, &[MIDDLE]).await;
    let middle = node(MIDDLE, Some(FAR), &[NEAR]).await;
    let near = node(NEAR, Some(MIDDLE), &[]).await;
    for tunnel in [middle.watch(), near.watch()] {
        tunnel.until(0, WITHIN, is(VpnState::Connected)).await;
    }
    leaves_by_the_exit(&middle.helper, &far.egress).await;
    leaves_by_the_exit(&near.helper, &middle.egress).await;
    leaves_by_the_exit(&middle.helper, &far.egress).await;
}

/// A node does not use one it serves, and serving that one goes on.
///
/// Control: let `Offering::yield_to_tunnel` give every peer to the tunnel -> the first node's
/// tunnel ends.
#[tokio::test(flavor = "multi_thread")]
async fn a_node_is_not_used_by_one_it_uses() {
    const FIRST: &str = common::test_user!("fyra7v");
    const SECOND: &str = common::test_user!("sven7v");
    citadel_logging::setup_log();
    let network = Network::of(&[FIRST, SECOND]).await;
    let node = |name, uses, serves| network.runs(Says { name, uses, serves });
    let second = node(SECOND, None, &[FIRST]).await;
    let first = node(FIRST, Some(SECOND), &[SECOND]).await;
    let used = first.watch();
    used.until(0, WITHIN, is(VpnState::Connected)).await;
    let refused = second.watch();
    let agent = &second.agent;
    agent
        .turn_vpn_on_through_person(second.cid, first.cid)
        .await;
    refused.until(0, WITHIN, is(LOOPS)).await;
    leaves_by_the_exit(&first.helper, &second.egress).await;
    assert_eq!(
        used.states.lock().unwrap().last(),
        Some(&VpnState::Connected)
    );
}

/// Both files name the other as the exit, and both start together: one tunnel runs, the one of
/// the lower cid, and the other says why it does not.
#[tokio::test(flavor = "multi_thread")]
async fn both_turn_on_at_once_one_works() {
    const ONE: &str = common::test_user!("onni7w");
    const OTHER: &str = common::test_user!("otto7w");
    citadel_logging::setup_log();
    let network = Network::of(&[ONE, OTHER]).await;
    let node = |name, uses, serves| network.runs(Says { name, uses, serves });
    let (one, other) = tokio::join!(
        node(ONE, Some(OTHER), &[OTHER]),
        node(OTHER, Some(ONE), &[ONE])
    );
    let (works, stops) = match one.cid < other.cid {
        true => (one, other),
        false => (other, one),
    };
    let (working, stopped) = (works.watch(), stops.watch());
    working.until(0, WITHIN, is(VpnState::Connected)).await;
    stopped.until(0, WITHIN, is(LOOPS)).await;
    leaves_by_the_exit(&works.helper, &stops.egress).await;
}
