//! A member uses another's computer as its VPN server (docs/plans/vpn/03-roles-and-capabilities.md
//! §3.6), end to end: the production server as its own process, two real agents, the offering one
//! run from a start-up file with its egress in memory. The other sees the offer under its contact's
//! name, cannot turn on through it before agreeing, and its traffic then leaves there.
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
use citadel_internal_service_types::vpn::{
    VpnFailureReason, VpnOfferedServer, VpnServerChoice, VpnServerSource, VpnSettings, VpnState,
};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use common::production_server::{sign_in_dir, test_identity_toml};
use common::production_server_process::ServerProcess;
use std::path::Path;
use std::time::Duration;
use tokio::time::timeout;
use uuid::Uuid;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::member_machine::{helper, Watch};
use vpn_workspace_exit_support::outage::leaves_by_the_exit;
use vpn_workspace_exit_support::{exit_file, password, session_of, MemoryEgress};

const LENDER: &str = common::test_user!("lena7x");
const MEMBER: &str = common::test_user!("mema7x");

async fn offered(agent: &StoredAgent, cid: u64) -> Vec<VpnOfferedServer> {
    let request_id = Uuid::new_v4();
    let get = InternalServiceRequest::GetVpnSettings { request_id, cid };
    match agent.vpn_answer(cid, get).await {
        InternalServiceResponse::VpnSettings(view) => view.offered,
        other => panic!("no view: {other:?}"),
    }
}

/// Control: have `Confirmed::told` name only the served -> no row ever comes.
#[tokio::test(flavor = "multi_thread")]
async fn a_member_sees_agrees_to_and_uses_a_persons_line() {
    citadel_logging::setup_log();
    let binary = Path::new(env!("CARGO_BIN_EXE_citadel-workspace-server-kernel"));
    let (data, stores) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let identity = test_identity_toml(&sign_in_dir());
    let server = ServerProcess::start_kept(binary, data.path(), "", &identity);
    for name in [LENDER, MEMBER] {
        register_from_store(&stores.path().join(name), server.addr, name, password(name))
            .await
            .unwrap();
    }
    let egress = MemoryEgress::default();
    let mut lends = exit_file(server.addr, LENDER, egress.clone());
    lends.startup.peers = Peers::Named([MEMBER.to_string()].into());
    // The member's agent keeps itself connected to the lender as a contact; its file asks for no VPN.
    let mut contact = exit_file(server.addr, MEMBER, MemoryEgress::default());
    contact.startup.peers = Peers::Named([LENDER.to_string()].into());
    contact.startup.exit = None;
    let machine = helper();
    let start = |name: &'static str, file, socket: Option<std::path::PathBuf>| {
        let store = stores.path().join(name);
        async move {
            let configure = |agent: StoredAgent| {
                let agent = agent
                    .with_supervisor(AGENT_SUPERVISOR)
                    .with_vpn_startup(file);
                match socket {
                    Some(socket) => agent.with_vpn_helper(socket),
                    None => agent,
                }
            };
            let started = stored_agent_reconnecting(&store, SERVER_RECONNECT, configure);
            let (_, agent, running) = started.await.unwrap();
            let cid = timeout(WITHIN, session_of(&agent, name)).await.unwrap();
            (agent, cid, running)
        }
    };
    let (_lender, lender_cid, _runs) = start(LENDER, lends, None).await;
    let (member, cid, _runs) = start(MEMBER, contact, Some(machine.socket.clone())).await;
    member.connect_to_person(cid, lender_cid).await;

    let row = timeout(WITHIN, async {
        loop {
            let rows = offered(&member, cid).await;
            if let Some(row) = rows.into_iter().find(|row| row.cid == lender_cid) {
                return row;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    })
    .await
    .expect("the lender's row");
    assert_eq!(
        (row.label.as_str(), row.source),
        (LENDER, VpnServerSource::Person)
    );
    assert!(!row.agreed);

    let settings = VpnSettings {
        enabled: true,
        server: VpnServerChoice::Person { cid: lender_cid },
        ..VpnSettings::unchosen()
    };
    let turn_on = InternalServiceRequest::SetVpnSettings {
        request_id: Uuid::new_v4(),
        cid,
        settings,
    };
    match member.vpn_answer(cid, turn_on).await {
        InternalServiceResponse::VpnSettingsFailure(no) => {
            assert_eq!(no.reason, VpnFailureReason::NoConsent)
        }
        other => panic!("turned on without agreeing: {other:?}"),
    }

    let watch = Watch::start(member.clone(), cid, machine.machine.clone());
    member.turn_vpn_on_through_person(cid, lender_cid).await;
    let connected = |seen: &[VpnState]| seen.last() == Some(&VpnState::Connected);
    watch.until(0, WITHIN, connected).await;
    leaves_by_the_exit(&machine, &egress).await;
}
