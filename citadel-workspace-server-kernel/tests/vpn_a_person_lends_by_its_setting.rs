//! A person lends their computer's line by its setting, and a member uses it (docs/plans/vpn/07-exit.md
//! §7.13), end to end: the production server as its own process and two real agents, the lender's
//! line in memory. The member agrees, its traffic leaves there, and turning the setting off ends
//! that at once with both told.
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
    VpnAction, VpnFailureReason, VpnOfferedServer, VpnServerChoice, VpnServerSource, VpnSettings,
    VpnState, VpnStopReason,
};
use citadel_internal_service_types::vpn_offer::{
    VpnCannotLend, VpnOffer, VpnOfferRefusal, VpnOfferState, VpnOfferView, VpnOfferedTo,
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

const LENDER: &str = common::test_user!("lenb7x");
const MEMBER: &str = common::test_user!("memb7x");

async fn offered(agent: &StoredAgent, cid: u64) -> Vec<VpnOfferedServer> {
    let request_id = Uuid::new_v4();
    let get = InternalServiceRequest::GetVpnSettings { request_id, cid };
    match agent.vpn_answer(cid, get).await {
        InternalServiceResponse::VpnSettings(view) => view.offered,
        other => panic!("no view: {other:?}"),
    }
}

async fn lend(agent: &StoredAgent, cid: u64, enabled: bool, to: VpnOfferedTo) -> VpnOfferView {
    let set = InternalServiceRequest::SetVpnOffer {
        request_id: Uuid::new_v4(),
        cid,
        offer: VpnOffer {
            enabled,
            to,
            ..VpnOffer::unchosen()
        },
    };
    view(agent, cid, set).await
}

async fn view(agent: &StoredAgent, cid: u64, ask: InternalServiceRequest) -> VpnOfferView {
    match agent.vpn_offer_answer(cid, ask).await {
        InternalServiceResponse::VpnOffer(view) => view,
        other => panic!("no view of the lending: {other:?}"),
    }
}

async fn used_by(agent: &StoredAgent, cid: u64, who: &[u64]) {
    let get = || InternalServiceRequest::GetVpnOffer {
        request_id: Uuid::new_v4(),
        cid,
    };
    let seen = async {
        while view(agent, cid, get()).await.used_by != who {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    timeout(WITHIN, seen).await.expect("who uses the line");
}

/// Controls: `Standings::told_of` names nobody -> no row; `Lent::turn_off` keeps the exit -> the
/// member stays connected; `apply` leaves the standings alone -> likewise.
#[tokio::test(flavor = "multi_thread")]
async fn a_line_lent_by_its_setting_is_used_until_it_is_turned_off() {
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
    lends.startup.exit = None;
    lends.startup.peers = Peers::Named([MEMBER.to_string()].into());
    // The member's agent keeps itself connected to the lender as a contact; its file asks for no VPN.
    let mut contact = exit_file(server.addr, MEMBER, MemoryEgress::default());
    contact.startup.peers = Peers::Named([LENDER.to_string()].into());
    contact.startup.exit = None;
    let machine = helper();
    let line = egress.clone();
    let start = |name: &'static str, file, socket: Option<std::path::PathBuf>| {
        let line = line.clone();
        let store = stores.path().join(name);
        async move {
            let configure = |agent: StoredAgent| {
                let agent = agent
                    .with_supervisor(AGENT_SUPERVISOR)
                    .with_vpn_startup(file);
                match socket {
                    Some(socket) => agent.with_vpn_helper(socket),
                    None => agent.with_vpn_line(move || Box::new(line.clone())),
                }
            };
            let started = stored_agent_reconnecting(&store, SERVER_RECONNECT, configure);
            let (_, agent, running) = started.await.unwrap();
            let cid = timeout(WITHIN, session_of(&agent, name)).await.unwrap();
            (agent, cid, running)
        }
    };
    let (lender, lender_cid, _runs) = start(LENDER, lends, None).await;
    let (member, cid, _runs) = start(MEMBER, contact, Some(machine.socket.clone())).await;
    member.connect_to_person(cid, lender_cid).await;

    let everybody = || VpnOfferedTo::Everybody;
    // The member's helper is of a system that cannot: nothing is turned on, and the page is told why.
    let cannot = VpnCannotLend::NotOnThisSystem;
    let on = InternalServiceRequest::SetVpnOffer {
        request_id: Uuid::new_v4(),
        cid,
        offer: VpnOffer {
            enabled: true,
            to: everybody(),
            ..VpnOffer::unchosen()
        },
    };
    match member.vpn_offer_answer(cid, on).await {
        InternalServiceResponse::VpnOfferFailure(no) => {
            assert_eq!(no.reason, VpnOfferRefusal::CannotLend(cannot))
        }
        other => panic!("lent by a computer that cannot: {other:?}"),
    }
    assert!(
        offered(&member, cid).await.is_empty(),
        "nothing is lent yet"
    );
    let lent = lend(&lender, lender_cid, true, everybody()).await;
    assert_eq!((lent.state, lent.used_by), (VpnOfferState::On, vec![]));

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
    used_by(&lender, lender_cid, &[cid]).await;

    // Taken off the offer while connected: it ends at once, though the line is lent on.
    let somebody = VpnOfferedTo::Chosen {
        people: vec![lender_cid],
        rooms: vec![],
    };
    let lent = lend(&lender, lender_cid, true, somebody).await;
    assert_eq!(lent.state, VpnOfferState::On);
    let not_for_it = |seen: &[VpnState]| matches!(seen.last(), Some(VpnState::Stopped(_)));
    watch.until(0, WITHIN, not_for_it).await;
    used_by(&lender, lender_cid, &[]).await;

    // Offered to it again, used again, and turned off.
    let _lent = lend(&lender, lender_cid, true, everybody()).await;
    let row = async {
        while offered(&member, cid).await.is_empty() {
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    };
    timeout(WITHIN, row).await.expect("the row again");
    member.turn_vpn_off(cid).await;
    member.turn_vpn_on_through_person(cid, lender_cid).await;
    watch.until(0, WITHIN, connected).await;
    // The member takes its agreement back: its tunnel ends, and one it agrees to anew runs.
    let withdraw = InternalServiceRequest::VpnAct {
        request_id: Uuid::new_v4(),
        cid,
        action: VpnAction::WithdrawPerson { cid: lender_cid },
    };
    member.vpn_answer(cid, withdraw).await;
    let changed =
        |seen: &[VpnState]| seen.last() == Some(&VpnState::Stopped(VpnStopReason::ServerChanged));
    watch.until(0, WITHIN, changed).await;
    member.turn_vpn_off(cid).await;
    member.turn_vpn_on_through_person(cid, lender_cid).await;
    watch.until(0, WITHIN, connected).await;

    let lent = lend(&lender, lender_cid, false, everybody()).await;
    assert_eq!((lent.state, lent.used_by), (VpnOfferState::Off, vec![]));
    let told =
        |seen: &[VpnState]| seen.last() == Some(&VpnState::Stopped(VpnStopReason::NoLongerOffered));
    watch.until(0, WITHIN, told).await;
}
