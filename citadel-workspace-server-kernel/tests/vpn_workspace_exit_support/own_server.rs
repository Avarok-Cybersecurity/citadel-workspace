//! The workspace server as the exit itself: the production server with its own `[vpn_exit]`, in
//! this process so its egress is the test's, and an admin.

use super::admin::{admin, Asks};
use super::MemoryEgress;
use citadel_internal_service_test_common::get_free_port;
use citadel_workspace_server_kernel::config::ServerConfig;
use citadel_workspace_server_kernel::kernel::sign_in::native::siteverify::CloudflareSiteVerify;
use citadel_workspace_server_kernel::run_server_with_site_verify;
use common::production_server::{
    server_config_toml, sign_in_dir, sign_in_without_admission, test_identity_toml,
};
use std::net::SocketAddr;
use std::sync::Arc;

/// How a member's agent and its page name the server at the other end of the session itself.
pub const OWN_SERVER: u64 = 0;
/// The name its operator gave the exit (own_exit.toml).
pub const LABEL: &str = "the office";

pub struct OwnServer {
    pub addr: SocketAddr,
    pub admin: Asks,
    pub egress: MemoryEgress,
}

/// A server that is an exit, once `first`, its admin, is signed in.
pub async fn own_server(first: &'static str) -> OwnServer {
    let addr: SocketAddr = ([127, 0, 0, 1], get_free_port()).into();
    let tail = format!(
        "allow_first_connect_admin = true\n{}\n[vpn_exit]\n{}",
        sign_in_without_admission(&sign_in_dir()),
        include_str!("own_exit.toml"),
    );
    let identity = test_identity_toml(&sign_in_dir());
    let config: ServerConfig =
        toml::from_str(&server_config_toml(addr, &tail, &identity)).expect("config");
    let egress = MemoryEgress::default();
    let (verify, exit) = (CloudflareSiteVerify::new().expect("verify"), egress.clone());
    drop(tokio::spawn(async move {
        run_server_with_site_verify(config, None, Arc::new(verify), Arc::new(exit)).await
    }));
    for _ in 0..200 {
        if std::net::TcpStream::connect(addr).is_ok() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    OwnServer {
        addr,
        admin: admin(addr, first).await,
        egress,
    }
}
