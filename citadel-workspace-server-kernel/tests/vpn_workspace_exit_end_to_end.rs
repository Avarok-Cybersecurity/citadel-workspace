//! An exit serving its whole workspace (docs/plans/vpn/07 §7.10), end to end: the production
//! server as its own process, the exit and a member as agents started with unattended start-up
//! files (the exit's is the renderer's `workspace = true` sample), the member's tunnel opened
//! through the SDK. Only the exit's device and firewall are memory: the root jobs test those.
//!
//! 1. The member holds Use VPN: the server says yes, the exit grants it, and a packet the member
//!    sends leaves by the exit's egress.
//! 2. The admin makes the member a guest: the exit closes the tunnel, NotForYou. The member asked
//!    to be recorded, so the connection is in the day file beside the exit's agent's accounts.
//! 3. A member again: the exit takes it back, and grants a new ask.
//! 4. The server is killed: the last yes is good for a while (ten minutes, kernel/vpn/standings),
//!    so the exit goes on serving.
//!
//! Controls: in `standings/confirmed.rs` take every word as a yes → step 2 times out; have the
//! member ask for nobody (`vpn/confirm_me.rs`) → the exit never takes it.
#![cfg(all(feature = "vpn", unix))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::vpn_startup::{
    Account, ClientRole, Peers, Startup, Then, UnattendedVpn,
};
use citadel_internal_service_test_common::stored_agent::{register_from_store, stored_agent};
use citadel_internal_service_types::vpn::{VpnPath, VpnProfile, VpnRecordsChoice};
use citadel_sdk::vpn::citadel_vpn::{
    Ask as Asked, ClientChoices, CloseReason, OnAgentGone, RecordsChoice, RefuseReason,
    SendThrough, Want, Wish,
};
use citadel_sdk::vpn::{open, Ended, Wishes};
use citadel_workspace_types::roles::{GUEST_ROLE_ID, MEMBER_ROLE_ID};
use common::production_server::{sign_in_dir, test_identity_toml};
use common::production_server_process::ServerProcess;
use futures::SinkExt;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::admin::{admin, ask, Ask};
use vpn_workspace_exit_support::*;

const ADMIN: &str = common::test_user!("olive7w");
const EXIT_USER: &str = common::test_user!("xavier7w");
const MEMBER: &str = common::test_user!("mia7w");
/// Longer than an exit waits for a first word, or looks whether one ran out.
const STILL_SERVED: Duration = Duration::from_secs(15);

/// All traffic, of a member that wants its connections recorded and agreed to the sample's days.
fn recorded() -> Wishes {
    let ask = Asked {
        want: Want::Everything,
        records: RecordsChoice::On,
        round: 0,
    };
    Wishes::always(Wish {
        ask,
        agreed: Some(30),
    })
}

/// The one day file the exit of account `cid` keeps in its agent's `store`, once it holds a
/// connection.
async fn day_file(store: &Path, cid: u64) -> String {
    let folder = store.join("vpn-connection-records").join(cid.to_string());
    loop {
        for day in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
            let text = std::fs::read_to_string(day.path()).unwrap();
            if text.lines().count() > 2 {
                return text;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// The member's file: a client of the exit, with no helper, so its tunnel's ends are the test's.
fn member_file(server: SocketAddr, store: &Path) -> UnattendedVpn {
    let client = Some(ClientRole {
        exit: EXIT_USER.into(),
        choices: ClientChoices {
            send_through: SendThrough::All,
            local_network: false,
            on_agent_gone: OnAgentGone::Restore,
            accept_overlap: false,
        },
        include_citadel: false,
        records: VpnRecordsChoice::ServerSetting,
        records_days_agreed: 0,
        profile: VpnProfile::Balanced,
        path: VpnPath::Automatic,
        helper_socket: store.join("no-helper.sock"),
    });
    let startup = Startup {
        account: Account {
            server: server.to_string(),
            username: MEMBER.into(),
            password_file: "/unused/the-test-passes-the-password".into(),
        },
        peers: Peers::Named(vec![]),
        client,
        exit: None,
        vpn_relay: Some(false),
    };
    let egress = std::sync::Arc::new(citadel_sdk::vpn::MachineExit);
    UnattendedVpn {
        startup,
        password: password(MEMBER),
        egress,
        then: Then::Run,
        ended: std::sync::Arc::new(|_| {}),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_workspace_exit_serves_a_member_until_its_role_changes_and_while_the_server_is_away() {
    citadel_logging::setup_log();
    let binary = Path::new(env!("CARGO_BIN_EXE_citadel-workspace-server-kernel"));
    let identity = test_identity_toml(&sign_in_dir());
    let mut server = ServerProcess::start(binary, "allow_first_connect_admin = true\n", &identity);
    let addr = server.addr;
    let asks = admin(addr, ADMIN).await;
    let stores = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (exit_store, member_store) = (stores.0.path(), stores.1.path());
    register_from_store(exit_store, addr, EXIT_USER, password(EXIT_USER))
        .await
        .unwrap();
    register_from_store(member_store, addr, MEMBER, password(MEMBER))
        .await
        .unwrap();

    let egress = MemoryEgress::default();
    let file = exit_file(addr, EXIT_USER, egress.clone());
    let (_, exit, _exit_running) = stored_agent(exit_store, |s| s.with_vpn_startup(file))
        .await
        .unwrap();
    let exit_cid = timeout(WITHIN, session_of(&exit, EXIT_USER))
        .await
        .expect("signed in");
    ask(&asks, Ask::Advertise(exit_cid)).await;
    let file = member_file(addr, member_store);
    let (_, member, _member_running) = stored_agent(member_store, |s| s.with_vpn_startup(file))
        .await
        .unwrap();
    let mut ends = timeout(WITHIN, ends_to(&member, MEMBER, exit_cid))
        .await
        .expect("the member reached the exit");

    // 1. Served: granted, and a packet leaves by the egress.
    let grant = timeout(WITHIN, open(&mut ends, recorded()))
        .await
        .expect("answered in time")
        .expect("the exit granted the member");
    let (v4, _) = grant.v4.expect("a v4 address from the pool");
    ends.1.send(udp_from(v4)).await.unwrap();
    let out = timeout(WITHIN, egress.next_sent()).await.expect("sent out");
    assert_eq!(&out.0[12..20], &[v4.octets(), [1, 1, 1, 1]].concat()[..]);

    // 2. A guest: no longer for this member.
    ask(&asks, Ask::Role(MEMBER, GUEST_ROLE_ID)).await;
    let reason = timeout(WITHIN, closed(&mut ends.0))
        .await
        .expect("closed in time");
    assert_eq!(reason, Some(CloseReason::NotForYou));
    let member_cid = cid_of(&member, MEMBER).unwrap();
    let text = timeout(WITHIN, day_file(exit_store, exit_cid))
        .await
        .expect("the connection is in the exit's file");
    let line = format!("\t{member_cid}\tudp\t1.1.1.1\t443\t32\t0");
    assert!(text.trim_end().ends_with(&line), "{text}");

    // 3. A member again: refused until the exit hears of it, then a new ask is granted.
    ask(&asks, Ask::Role(MEMBER, MEMBER_ROLE_ID)).await;
    let granted = async {
        while let Err(why) = open(&mut ends, recorded()).await {
            assert!(
                matches!(why, Ended::Refused(RefuseReason::NotForYou)),
                "{why:?}"
            );
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    timeout(WITHIN, granted)
        .await
        .expect("the exit granted the member again");

    // 4. The server gone: the last yes is good for a while yet.
    server.kill();
    let ended = timeout(STILL_SERVED, closed(&mut ends.0)).await;
    assert!(ended.is_err(), "the exit ended it: {ended:?}");
}
