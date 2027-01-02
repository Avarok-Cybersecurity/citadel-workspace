//! A workspace with an exit and a member whose tunnel is up, over a server that can go away: the
//! production server as its own process, its data kept on disk so its accounts survive; the exit
//! and the member as agents with unattended start-up files and the agent's supervisor.

use super::admin::{admin, ask, Ask};
use super::member_machine::{helper, Helper, Watch};
use super::*;
use crate::vpn_members::WITHIN;
use citadel_internal_service::vpn_startup::{Account, ClientRole, Peers, Startup};
use citadel_internal_service::{ReconnectPolicy, AGENT_SUPERVISOR};
use citadel_internal_service_test_common::stored_agent::{
    register_from_store, stored_agent_reconnecting,
};
use citadel_internal_service_types::vpn::{VpnPath, VpnProfile, VpnRecordsChoice, VpnState};
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, OnAgentGone, SendThrough};
use common::production_server::{sign_in_dir, test_identity_toml};
use common::production_server_process::ServerProcess;
use std::path::{Path, PathBuf};
use tokio::time::timeout;

/// The names of the workspace's admin, its exit's account and the member.
pub struct Names {
    pub admin: &'static str,
    pub exit: &'static str,
    pub member: &'static str,
}

pub struct Workspace {
    pub server: ServerProcess,
    pub data: tempfile::TempDir,
    pub exit: StoredAgent,
    pub member: StoredAgent,
    pub helper: Helper,
    pub watch: Watch,
    egress: MemoryEgress,
    _stores: (tempfile::TempDir, tempfile::TempDir),
}

/// A client of `exit` through `helper_socket`, the kill switch on.
pub fn client_of(exit: &str, helper_socket: PathBuf) -> ClientRole {
    ClientRole {
        exit: exit.into(),
        choices: ClientChoices {
            send_through: SendThrough::All,
            local_network: false,
            on_agent_gone: OnAgentGone::Hold,
            accept_overlap: false,
        },
        include_citadel: false,
        records: VpnRecordsChoice::ServerSetting,
        records_days_agreed: 0,
        profile: VpnProfile::Balanced,
        path: VpnPath::Automatic,
        helper_socket,
    }
}

/// The member's file: a client of the exit through `helper_socket`.
pub fn member_file(server: SocketAddr, names: &Names, helper_socket: PathBuf) -> UnattendedVpn {
    let startup = Startup {
        account: Account {
            server: server.to_string(),
            username: names.member.into(),
            password_file: "/unused/the-test-passes-the-password".into(),
        },
        peers: Peers::Named(vec![]),
        client: Some(client_of(names.exit, helper_socket)),
        exit: None,
        vpn_relay: Some(false),
    };
    UnattendedVpn {
        startup,
        password: password(names.member),
        egress: Arc::new(citadel_sdk::vpn::MachineExit),
        then: Then::Run,
        ended: Arc::new(|_| {}),
    }
}

/// The workspace before its member's agent runs: the server, the exit serving and offered, the
/// member's account registered from its store, and its machine's helper.
pub struct Ground {
    pub server: ServerProcess,
    pub data: tempfile::TempDir,
    pub exit: StoredAgent,
    pub helper: Helper,
    pub egress: MemoryEgress,
    pub stores: (tempfile::TempDir, tempfile::TempDir),
}

impl Ground {
    pub async fn ready(names: &Names, policy: ReconnectPolicy) -> Self {
        let binary = Path::new(env!("CARGO_BIN_EXE_citadel-workspace-server-kernel"));
        let identity = test_identity_toml(&sign_in_dir());
        let data = tempfile::tempdir().unwrap();
        let admin_first = "allow_first_connect_admin = true\n";
        let server = ServerProcess::start_kept(binary, data.path(), admin_first, &identity);
        let addr = server.addr;
        let asks = admin(addr, names.admin).await;
        let stores = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        for (store, user) in [(&stores.0, names.exit), (&stores.1, names.member)] {
            register_from_store(store.path(), addr, user, password(user))
                .await
                .unwrap();
        }

        let egress = MemoryEgress::default();
        let file = exit_file(addr, names.exit, egress.clone());
        let exit = running(stores.0.path(), policy, file).await;
        let exit_cid = timeout(WITHIN, session_of(&exit, names.exit))
            .await
            .expect("signed in");
        ask(&asks, Ask::Advertise(exit_cid)).await;
        Self {
            server,
            data,
            exit,
            helper: helper(),
            egress,
            stores,
        }
    }
}

/// A packet from the member's machine leaves by the exit's egress.
pub async fn leaves_by_the_exit(helper: &Helper, egress: &MemoryEgress) {
    let v4 = helper.device_v4().expect("the device has its address");
    helper.send(&udp_packet(v4));
    let out = timeout(WITHIN, egress.next_sent()).await.expect("sent out");
    assert_eq!(&out.0[12..20], &[v4.octets(), [1, 1, 1, 1]].concat()[..]);
}

impl Workspace {
    /// The member's tunnel connected by itself, both agents reconnecting by `policy`.
    pub async fn connected(names: Names, policy: ReconnectPolicy) -> Self {
        let Ground {
            server,
            data,
            exit,
            helper,
            egress,
            stores,
        } = Ground::ready(&names, policy).await;
        let file = member_file(server.addr, &names, helper.socket.clone());
        let member = running(stores.1.path(), policy, file).await;
        let member_cid = timeout(WITHIN, session_of(&member, names.member))
            .await
            .expect("signed in");
        let watch = Watch::start(member.clone(), member_cid, helper.machine.clone());
        watch
            .until(0, WITHIN, |s| s.last() == Some(&VpnState::Connected))
            .await;
        Self {
            server,
            data,
            exit,
            member,
            helper,
            watch,
            egress,
            _stores: stores,
        }
    }

    pub async fn leaves_by_the_exit(&self) {
        leaves_by_the_exit(&self.helper, &self.egress).await;
    }
}

/// An agent on `store` running `file`, until the test ends.
async fn running(store: &Path, policy: ReconnectPolicy, file: UnattendedVpn) -> StoredAgent {
    let configure = |s: StoredAgent| {
        s.with_supervisor(AGENT_SUPERVISOR)
            .with_vpn_startup(file)
            .with_recorded_machine()
    };
    let (_, agent, _running) = stored_agent_reconnecting(store, policy, configure)
        .await
        .unwrap();
    agent
}
