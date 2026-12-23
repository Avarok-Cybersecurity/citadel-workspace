//! One node of the three-node NAT lab (`docker/nat_lab`): A and C each behind a symmetric NAT
//! router, B public, a server and a TURN relay. A calls C; the call starts on TURN, moves through
//! B (PeerRelay), and returns to its warm TURN allocation when B stops volunteering. A judges it
//! ([`judge`]) and its exit code is the lab's verdict.
//!
//! Its crate builds citadel_sdk with `nat-lab`, which makes the protocol claim the volunteer-relaying version; the
//! release scan refuses any binary built that way (`ci/wasm-test-surface.mjs --native`).

mod identity;
mod judge;
mod node;
mod scenario;

use citadel_io::tokio;
use citadel_sdk::prelude::*;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::str::FromStr;
use std::time::Duration;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Role {
    Server,
    /// B: public, forwards between A and C when the run volunteers.
    Volunteer,
    /// A (`lead`, which judges the call) or C.
    End {
        lead: bool,
    },
}

pub struct Turn {
    pub url: String,
    pub user: String,
    pub password: String,
}

/// Everything a node reads from its environment. Nothing has a default: a missing variable stops
/// the node at once, naming it.
pub struct Lab {
    pub role: Role,
    pub server: String,
    pub stun: [String; 3],
    pub mode: judge::Mode,
}

pub struct Account {
    /// `a`, `b` or `c`; the account is `lab_<name>`.
    pub name: String,
    pub password: String,
    pub sync_dir: PathBuf,
    /// The node's account store, kept between its registration and its sign-in.
    pub state_dir: String,
}

pub fn env(key: &'static str) -> String {
    std::env::var(key).unwrap_or_else(|_| panic!("the NAT lab needs {key} set"))
}

pub fn env_secs(key: &'static str) -> Duration {
    let raw = env(key);
    Duration::from_secs(
        raw.parse()
            .unwrap_or_else(|_| panic!("{key}={raw} is not seconds")),
    )
}

pub fn username(name: &str) -> String {
    format!("lab_{name}")
}

impl Lab {
    fn from_env() -> Self {
        let role = match env("LAB_ROLE").as_str() {
            "server" => Role::Server,
            "volunteer" => Role::Volunteer,
            "lead" => Role::End { lead: true },
            "end" => Role::End { lead: false },
            other => panic!("LAB_ROLE={other}: expected server, volunteer, lead or end"),
        };
        let mode = match env("LAB_MODE").as_str() {
            "volunteer" => judge::Mode::Volunteer,
            "no-volunteer" => judge::Mode::NoVolunteer,
            other => panic!("LAB_MODE={other}: expected volunteer or no-volunteer"),
        };
        Lab {
            role,
            server: env("CITADEL_SERVER_ADDR"),
            stun: [env("STUN_0_ADDR"), env("STUN_1_ADDR"), env("STUN_2_ADDR")],
            mode,
        }
    }

    /// The parts every lab node shares; the production link manager, since volunteering runs on
    /// managed pairs only. The backend is named: left out, a node picks a fresh directory of its
    /// own, and a sign-in would not find the account its registration stored.
    pub fn builder(
        &self,
        node_type: NodeType,
        backend: BackendType,
    ) -> Result<DefaultNodeBuilder, NetworkError> {
        let links = LinkManagerMode::production().map_err(|e| NetworkError::msg(e.to_string()))?;
        let mut builder = DefaultNodeBuilder::default();
        let _ = builder
            .with_node_type(node_type)
            .with_backend(backend)
            .with_link_manager(links)
            .with_stun_servers(self.stun.clone())
            .with_direct_path(PRODUCTION_DIRECT_PATH_POLICY)
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level());
        Ok(builder)
    }
}

async fn serve(lab: &Lab) -> Result<(), NetworkError> {
    let addr = SocketAddr::from_str(&lab.server).map_err(|e| NetworkError::msg(e.to_string()))?;
    let kernel = citadel_sdk::prefabs::server::empty::EmptyKernel::<StackedRatchet>::default();
    let mut builder = lab.builder(NodeType::Server(addr), BackendType::InMemory)?;
    let _ = builder
        .with_server_id(citadel_sdk::test_common::TEST_SERVER_ID)
        .with_path_policy(citadel_sdk::test_common::localhost_path_policy())
        .with_server_limits(citadel_sdk::test_common::localhost_server_limits());
    let node = builder
        .build(kernel)
        .map_err(|e| NetworkError::msg(e.to_string()))?;
    node.await.map(|_| ())
}

#[tokio::main]
async fn main() {
    citadel_logging::setup_log();
    let lab = Lab::from_env();
    let result = match lab.role {
        Role::Server => serve(&lab).await,
        _ => {
            let account = Account {
                name: env("LAB_NAME"),
                password: env("LAB_PASSWORD"),
                sync_dir: PathBuf::from(env("LAB_SYNC_DIR")),
                state_dir: env("LAB_STATE_DIR"),
            };
            node::run(&lab, &account).await
        }
    };
    match result {
        Ok(()) => println!("[nat-lab] {:?}: PASS", lab.role),
        Err(err) => {
            println!("[nat-lab] {:?}: FAIL: {err}", lab.role);
            std::process::exit(1);
        }
    }
}
