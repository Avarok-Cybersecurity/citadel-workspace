//! An exit serving its whole workspace (docs/plans/vpn/07 §7.10), end to end: the production
//! server as its own process, the exit and a member as agents started with unattended start-up
//! files (the exit's is the renderer's `[peers.workspace]` sample), the member's tunnel opened
//! through the SDK. Only the exit's device and firewall are memory: the root jobs test those.
//!
//! 1. The member holds Use VPN: the server says yes, the exit grants it, and a packet the member
//!    sends leaves by the exit's egress.
//! 2. The admin makes the member a guest: the exit closes the tunnel, NotForYou.
//! 3. A member again: the exit takes it back, and grants a new ask.
//! 4. The server is killed: once the last yes is older than it is good for, CouldNotCheck.
//!
//! Controls: in `unattended/held.rs` take every verdict as a yes → step 2 times out; make a
//! verdict good for ever → step 4 times out.
#![cfg(all(feature = "vpn", unix))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::vpn_startup::{
    Account, ClientRole, Peers, Role, Startup, Then, UnattendedVpn,
};
use citadel_internal_service_test_common::stored_agent::{register_from_store, stored_agent};
use citadel_internal_service_types::vpn::{VpnPath, VpnProfile};
use citadel_sdk::citadel_negotiation::VpnRoles;
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, CloseReason, OnAgentGone, SendThrough, Want};
use citadel_sdk::vpn::open;
use citadel_workspace_types::roles::{GUEST_ROLE_ID, MEMBER_ROLE_ID};
use citadel_workspace_types::workspace_vpn::{VpnAdvertisePolicy, WorkspaceVpnRequest as Req};
use common::production_server::{sign_in_dir, test_identity_toml};
use common::production_server_process::ServerProcess;
use futures::SinkExt;
use std::net::SocketAddr;
use std::path::Path;
use tokio::sync::{mpsc, oneshot};
use tokio::time::timeout;
use vpn_members::{hello, member, policy_answer, set_role, stay, WITHIN};
use vpn_workspace_exit_support::*;

const ADMIN: &str = common::test_user!("olive7w");
const EXIT_USER: &str = common::test_user!("xavier7w");
const MEMBER: &str = common::test_user!("mia7w");
/// The exit names its peers to the server every second; a yes stays good two.
const RESTATE: u64 = 1;

/// What the test asks of the admin's session.
enum Ask {
    Advertise(u64),
    Role(&'static str, &'static str),
}

type Asks = mpsc::UnboundedSender<(Ask, oneshot::Sender<()>)>;

/// The admin's session: the first to connect, so the workspace's admin; it does what it is asked.
async fn admin(addr: SocketAddr) -> Asks {
    let (asks, mut asked) = mpsc::unbounded_channel::<(Ask, oneshot::Sender<()>)>();
    let (up_tx, up_rx) = oneshot::channel();
    member(
        addr,
        ADMIN,
        hello(VpnRoles::OFF, None),
        move |_conn, _lane, mut tx, mut rx| async move {
            let _ = up_tx.send(());
            while let Some((ask, done)) = asked.recv().await {
                match ask {
                    Ask::Advertise(exit) => {
                        let policy = VpnAdvertisePolicy {
                            advertised: vec![exit],
                            allow_citadel_relays: false,
                        };
                        policy_answer(&mut tx, &mut rx, Req::SetPolicy { policy }).await?;
                    }
                    Ask::Role(user, role) => set_role(&mut tx, &mut rx, user, role).await?,
                }
                let _ = done.send(());
            }
            stay().await
        },
    );
    timeout(WITHIN, up_rx)
        .await
        .expect("the admin connected")
        .expect("up");
    asks
}

async fn ask(asks: &Asks, ask: Ask) {
    let (done, answered) = oneshot::channel();
    asks.send((ask, done)).expect("the admin's session runs");
    timeout(WITHIN, answered)
        .await
        .expect("the admin was answered")
        .expect("done");
}

/// The member's file: a client of the exit, with no helper, so its tunnel's ends are the test's.
fn member_file(server: SocketAddr, store: &Path) -> UnattendedVpn {
    let role = Role::Client(ClientRole {
        exit: EXIT_USER.into(),
        choices: ClientChoices {
            send_through: SendThrough::All,
            local_network: false,
            on_agent_gone: OnAgentGone::Restore,
            accept_overlap: false,
        },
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
        role,
        vpn_relay: Some(false),
    };
    let egress = std::sync::Arc::new(citadel_internal_service::vpn_startup::MachineExit);
    UnattendedVpn {
        startup,
        password: password(MEMBER),
        egress,
        then: Then::Run,
        ended: std::sync::Arc::new(|_| {}),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_workspace_exit_serves_a_member_until_its_role_changes_or_the_server_cannot_answer() {
    citadel_logging::setup_log();
    let binary = Path::new(env!("CARGO_BIN_EXE_citadel-workspace-server-kernel"));
    let identity = test_identity_toml(&sign_in_dir());
    let mut server = ServerProcess::start(binary, "allow_first_connect_admin = true\n", &identity);
    let addr = server.addr;
    let asks = admin(addr).await;
    let stores = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (exit_store, member_store) = (stores.0.path(), stores.1.path());
    register_from_store(exit_store, addr, EXIT_USER, password(EXIT_USER))
        .await
        .unwrap();
    register_from_store(member_store, addr, MEMBER, password(MEMBER))
        .await
        .unwrap();

    let egress = MemoryEgress::default();
    let file = exit_file(addr, EXIT_USER, RESTATE, egress.clone());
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
    let grant = timeout(WITHIN, open(&mut ends, Want::Everything))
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

    // 3. A member again: taken back, and a new ask granted.
    ask(&asks, Ask::Role(MEMBER, MEMBER_ROLE_ID)).await;
    timeout(WITHIN, open(&mut ends, Want::Everything))
        .await
        .expect("answered in time")
        .expect("the exit granted the member again");

    // 4. The server gone: the last yes goes stale.
    server.kill();
    let reason = timeout(WITHIN, closed(&mut ends.0))
        .await
        .expect("closed in time");
    assert_eq!(
        reason,
        Some(CloseReason::CouldNotCheck),
        "None: the member's connection to the exit ended with the server"
    );
}
