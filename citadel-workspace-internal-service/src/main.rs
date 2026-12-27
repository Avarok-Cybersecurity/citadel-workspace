// A release build on Windows is a GUI-subsystem program: no console window opens when it is
// started from the Start menu, the login entry or the installer. Output then goes where
// `windows_shell::init` routes it. Debug builds keep the console a developer reads.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

use citadel_internal_service::kernel::web_transport::{self, WebTransportUpgrade};
use citadel_internal_service::tenant_host::{TenantHostSuffix, TENANT_HOST_SUFFIX_ENV};
use clap::Parser;
use std::error::Error;
use std::net::SocketAddr;
use std::path::PathBuf;

mod agent_link;
mod agent_tls;
#[cfg(test)]
mod answer_pairing_frames_tests;
mod app_net;
mod apps_authority;
mod browser_transports;
mod datagram_pair;
#[cfg(test)]
mod datagram_pair_tests;
mod fresh_start;
mod identity_setup;
mod legacy_wss_bridge;
mod listen_failure;
mod log_setup;
mod notice_token;
mod operator_key;
#[cfg(test)]
mod options_tests;
#[cfg(target_os = "linux")]
mod own_group;
mod p2p_kex_setup;
mod run;
mod server_certificate;
mod server_identity_codec;
mod shell_menu;
mod startup_config;
mod telemetry;
#[cfg(test)]
mod tls_test_support;
#[cfg(feature = "self-update")]
mod update_setup;
mod vpn_startup_setup;
#[cfg(all(feature = "vpn", unix))]
mod vpn_turn_off;
mod web_transport_route;
#[cfg(test)]
mod web_transport_route_tests;
#[cfg(windows)]
mod windows_shell;
mod workspace_relays;
#[cfg(test)]
mod workspace_relays_tests;

fn main() -> Result<(), Box<dyn Error>> {
    // Before anything is read or started, and before the runtime's threads.
    #[cfg(target_os = "linux")]
    own_group::give_back()?;
    #[cfg(all(feature = "vpn", unix))]
    vpn_turn_off::run_if_requested();
    serve()
}

#[tokio::main]
async fn serve() -> Result<(), Box<dyn Error>> {
    #[cfg(all(feature = "vpn", target_os = "linux"))]
    citadel_internal_service::keep_own_connections_apart()?;
    // Before anything that uses TLS: the agent's one crypto provider (agent_tls.rs).
    agent_tls::install()?;
    #[cfg(windows)]
    windows_shell::init();
    let result = run::run().await;
    // With no console, a failure printed by returning it from main is seen by nobody.
    #[cfg(windows)]
    if let Err(error) = &result {
        windows_shell::report_fatal(error.as_ref());
    }
    // An earlier agent's data, not started fresh: the status a launcher acts on (fresh_start).
    if let Err(refused) = &result {
        if refused.downcast_ref::<fresh_start::Refused>().is_some() {
            #[cfg(not(windows))]
            eprintln!("Error: {refused}");
            std::process::exit(fresh_start::START_FRESH_EXIT_CODE);
        }
    }
    result
}

/// What clap does for `Options::parse`, except that on Windows a usage error is also shown in
/// a dialog when there is no terminal to print it on.
fn parse_options() -> Options {
    match Options::try_parse() {
        Ok(options) => options,
        Err(error) => {
            #[cfg(windows)]
            if error.use_stderr() {
                windows_shell::report_fatal(&error);
            }
            error.exit()
        }
    }
}

#[derive(Debug, Parser)]
// `--version` prints "citadel-agent <Cargo.toml version>", which the release gates compare
// with the tag (scripts/release-version.sh, scripts/lib/assert-agent-version.sh).
#[command(
    name = "citadel-agent",
    version = env!("CARGO_PKG_VERSION"),
    about = "Used for running a local service for citadel applications"
)]
#[cfg_attr(
    all(feature = "vpn", unix),
    command(after_help = "If the internet is blocked: citadel-agent --turn-vpn-off")
)]
struct Options {
    #[arg(short, long)]
    bind: SocketAddr,
    #[arg(short, long)]
    dangerous: Option<bool>,
    /// Backend type, required: "filesystem" for persistent storage, "in-memory" for tests
    /// and development only (accounts and undelivered messages are lost on restart).
    #[arg(long)]
    backend: Option<String>,
    /// Data directory for the filesystem backend; required with it.
    #[arg(long)]
    data_dir: Option<String>,
    /// Comma-separated list of browser origins allowed to open a control
    /// connection, e.g. "http://localhost:5291". Pass "*" to accept any origin
    /// (development only). Required; may also be given as
    /// INTERNAL_SERVICE_ALLOWED_ORIGINS, which takes precedence.
    #[arg(long)]
    allowed_origins: Option<String>,
    /// Exactly three STUN servers, `host:port,host:port,host:port`, that this agent learns
    /// its public address from. Required; INTERNAL_SERVICE_STUN_SERVERS overrides it.
    #[arg(long)]
    stun_servers: Option<String>,
    /// When a direct P2P route is trusted and when it is demoted to the server relay, e.g.
    /// `probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000`. Required;
    /// INTERNAL_SERVICE_DIRECT_PATH overrides it.
    #[arg(long)]
    direct_path: Option<String>,
    /// The domain hosted workspaces live one label under, with a leading dot:
    /// ".work.avarok.net" for production, ".staging.avarok.net" for staging. A bare
    /// `<org><suffix>` address is dialled as `wss://<org><suffix>/`. Required;
    /// INTERNAL_SERVICE_TENANT_HOST_SUFFIX overrides it.
    #[arg(long)]
    tenant_host_suffix: Option<String>,
    /// Serve plain `ws://` only: no WebTransport and no legacy wss bridge.
    ///
    /// For the container behind a same-origin proxy, which is also the one case a
    /// non-loopback `--bind` is accepted (the proxy is the only way in). A hosted
    /// page cannot reach an agent started this way.
    #[arg(long)]
    no_tls: bool,
    /// Resolve every required setting and exit 0, before binding anything; exit non-zero
    /// with the reason when one does not resolve. What an updating agent asks of a staged
    /// version with its own command.
    #[arg(long)]
    check_launch: bool,
    /// The data directory the person agreed to start fresh from, in a launcher's dialog: when
    /// this agent refuses it as an earlier agent's, it is moved to the Trash and a new one begun.
    /// Any other directory, or a readable one, is left alone (fresh_start).
    #[arg(long)]
    start_fresh_from: Option<PathBuf>,
    /// Whole seconds the unsealed portable identity is kept after its last use. Required;
    /// INTERNAL_SERVICE_IDENTITY_UNLOCK_IDLE_SECS overrides it.
    #[arg(long)]
    identity_unlock_idle_secs: Option<String>,
    /// What to do with the WebTransport path the workspace server offers: `off` asks nothing
    /// and dials nothing; `measure` measures it in the background and reports it as a standby
    /// path, never moving the session; `upgrade` also moves the live session onto it while it
    /// measures good (AGENT_UPGRADE_POLICY), and home to the WebSocket when it degrades.
    /// Required; INTERNAL_SERVICE_WEBTRANSPORT overrides it.
    #[arg(long)]
    webtransport: Option<String>,
    /// The unattended VPN start-up file: an account the agent signs in to by itself and the role
    /// it takes (deploy/turn/render-vpn-proof.mjs writes it). INTERNAL_SERVICE_VPN_STARTUP
    /// overrides it. Refused by an agent built without VPN.
    #[arg(long)]
    vpn_startup: Option<PathBuf>,
    /// Instead of running the start-up file's account, deregister it from its server (it is
    /// never registered first), then exit: 0 once the server confirmed, 1 with the reason if not.
    #[arg(long)]
    vpn_deregister: bool,
}

impl Options {
    /// Which hosts are hosted workspaces (tenant_host.rs): the deployment's domain, env over
    /// CLI, required like the origins it pairs with.
    fn tenant_hosts(&self) -> Result<TenantHostSuffix, String> {
        TenantHostSuffix::resolve(
            std::env::var(TENANT_HOST_SUFFIX_ENV).ok().as_deref(),
            self.tenant_host_suffix.as_deref(),
        )
    }

    /// Whether the WebTransport path a server offers is measured or moved onto
    /// (kernel/web_transport): env
    /// over CLI, required, no default.
    fn web_transport(&self) -> Result<WebTransportUpgrade, String> {
        web_transport::resolve(
            std::env::var(web_transport::WEBTRANSPORT_ENV)
                .ok()
                .as_deref(),
            self.webtransport.as_deref(),
        )
    }
}

#[cfg(feature = "deadlock-detection")]
lazy_static::lazy_static! {
    static ref DEADLOCK_INIT: () = {
        let _ = std::thread::spawn(move || {
            info!(target: "gadget", "Executing deadlock detector ...");
            use std::thread;
            use std::time::Duration;
            use parking_lot::deadlock;
            use citadel_logging::*;
            loop {
                std::thread::sleep(Duration::from_secs(5));
                let deadlocks = deadlock::check_deadlock();
                if deadlocks.is_empty() {
                    continue;
                }

                error!(target: "citadel", "{} deadlocks detected", deadlocks.len());
                for (i, threads) in deadlocks.iter().enumerate() {
                    error!(target: "citadel", "Deadlock #{}", i);
                    for t in threads {
                        error!(target: "citadel", "Thread Id {:#?}", t.thread_id());
                        error!(target: "citadel", "{:#?}", t.backtrace());
                    }
                }
            }
        });
    };
}
