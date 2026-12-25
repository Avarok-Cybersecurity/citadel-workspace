//! The server people deploy, started in-process on a free loopback port.
//!
//! Built through `run_server_with_base_path` rather than a test node, so a
//! test against it proves something about the shipped wiring.

use citadel_internal_service_test_common::get_free_port;
use citadel_workspace_server_kernel::config::ServerConfig;
use citadel_workspace_server_kernel::kernel::server_identity::config::IdentityConfig;
use citadel_workspace_server_kernel::kernel::server_identity::key_file::{
    init_server_key, native_identity,
};
use citadel_workspace_server_kernel::kernel::sign_in::native::init_sign_in_seed;
use citadel_workspace_server_kernel::kernel::sign_in::turnstile::SiteVerify;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// `kernel.toml`'s required `stun_servers`, as the SDK's loopback test list: the tests build the
/// SDK with `localhost-testing`, under which no STUN server is ever contacted.
pub fn test_stun_servers_toml() -> String {
    let quoted: Vec<String> = citadel_sdk::test_common::LOCALHOST_STUN_SERVERS
        .iter()
        .map(|s| format!("{s:?}"))
        .collect();
    format!("stun_servers = [{}]", quoted.join(", "))
}

/// `kernel.toml`'s required `[advertise]`, off: a loopback test server has nothing to advertise.
pub const TEST_ADVERTISE_TOML: &str = "[advertise]\nenabled = false";

/// `kernel.toml`'s required `[path_policy]`: every path for every class, in the shipped order.
/// A table, so it goes after every top-level key.
pub fn test_path_policy_toml() -> String {
    let rules: Vec<String> = ["Direct", "PeerRelay", "Turn", "ServerRelay"]
        .iter()
        .enumerate()
        .map(|(weight, kind)| {
            format!(
                "[[path_policy.rules]]\nkind = \"{kind}\"\nenabled = true\n\
                 attempt_timeout_seconds = 30\ncost_weight = {weight}\n\
                 classes = [\"Control\", \"Msg\", \"File\", \"Media\"]\n"
            )
        })
        .collect();
    format!("[path_policy]\ndenied = []\n{}", rules.join("\n"))
}

/// The canonical domain every test server is configured with. A macro, so a test's username
/// constants can be built from it at compile time with [`test_user!`].
#[macro_export]
macro_rules! test_domain {
    () => {
        "kernel.test"
    };
}

/// `handle@<the test servers' canonical domain>`: the only names a test server registers.
#[macro_export]
macro_rules! test_user {
    ($handle:literal) => {
        concat!($handle, "@", $crate::test_domain!())
    };
}

pub const TEST_CANONICAL_DOMAIN: &str = test_domain!();

/// The shipped kernel.toml's `[mailbox]` table, alone, as TOML.
pub fn shipped_mailbox_toml() -> String {
    shipped_table_toml("mailbox")
}

/// The shipped kernel.toml's `[ended_pairs]` table, alone, as TOML: the server refuses to start
/// without one.
pub fn shipped_ended_pairs_toml() -> String {
    shipped_table_toml("ended_pairs")
}

/// The shipped kernel.toml's `[wake]` table, alone, as TOML: the server refuses to start without
/// one.
pub fn shipped_wake_toml() -> String {
    shipped_table_toml("wake")
}

fn shipped_table_toml(table: &str) -> String {
    let shipped: toml::Value = toml::from_str(include_str!(
        "../../../../docker/workspace-server/kernel.toml"
    ))
    .expect("the shipped kernel.toml parses");
    let mut only = toml::map::Map::new();
    only.insert(table.into(), shipped[table].clone());
    toml::to_string(&toml::Value::Table(only))
        .unwrap_or_else(|e| panic!("[{table}] serialises: {e}"))
}

/// `[identity]` for a test server: the test domain, no former ones, discovery by a pinned key,
/// its key seed in `dir` made the way an operator makes one (`--init-server-key`). Names are
/// `require_canonical`, the setting the test suite's `handle@<test domain>` names were written
/// against; a test of `allow_legacy` asks for it with [`pinned_identity_toml`].
pub fn test_identity_toml(dir: &Path) -> String {
    pinned_identity_toml(dir, TEST_CANONICAL_DOMAIN, "require_canonical")
}

/// `[identity]` for a `pinned` server named `canonical_domain` whose `registration_names` is
/// `names`, its key seed made in `dir`.
pub fn pinned_identity_toml(dir: &Path, canonical_domain: &str, names: &str) -> String {
    let key = dir.join("server-key");
    init_server_key(&key).expect("server key");
    format!(
        "[identity]\ncanonical_domain = \"{canonical_domain}\"\nformer_domains = []\n\
         discovery = \"pinned\"\nserver_key_file = \"{}\"\nregistration_names = \"{names}\"\n",
        key.display()
    )
}

fn free_addr() -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], get_free_port()))
}

/// A directory of its own for one server's sign-in files, holding a seed made the way an
/// operator makes one (`--init-sign-in-seed`). Kept for the life of the test process: the
/// server reads from it for as long as it runs.
pub fn sign_in_dir() -> PathBuf {
    let dir = tempfile::Builder::new()
        .prefix("citadel-sign-in-")
        .tempdir()
        .expect("temp dir")
        .keep();
    init_sign_in_seed(&dir.join("oprf-seed")).expect("seed");
    dir
}

/// `[sign_in]` for a server with post-quantum sign-in and no human check, its seed in `dir`.
pub fn sign_in_without_admission(dir: &Path) -> String {
    format!(
        "[sign_in]\noprf_seed_file = \"{}\"\nksf = \"owasp-floor\"\nsecurity_key_rp_id = \"localhost\"\nresume_max_lifetime_secs = 604800\nadmission = \"none\"\n",
        dir.join("oprf-seed").display()
    )
}

/// Starts the production server and returns once it accepts TCP connections.
pub async fn start_production_server() -> SocketAddr {
    start_production_server_with("").await
}

/// As `start_production_server`, with `extra_toml` appended to the kernel
/// config -- for a test whose property depends on a setting the deployed
/// server takes from `kernel.toml`. Sign-in is post-quantum, with no human check.
pub async fn start_production_server_with(extra_toml: &str) -> SocketAddr {
    let sign_in = sign_in_without_admission(&sign_in_dir());
    start_native_server(&format!("{extra_toml}\n{sign_in}"), None).await
}

/// The production server with `tail` (its `[sign_in]` included) appended to the kernel config,
/// asking `site_verify` for Turnstile verdicts when given, else Cloudflare.
pub async fn start_native_server(
    tail: &str,
    site_verify: Option<Arc<dyn SiteVerify>>,
) -> SocketAddr {
    let identity = test_identity_toml(&sign_in_dir());
    start_native_server_on(free_addr(), tail, site_verify, &identity).await
}

/// A production server, post-quantum sign-in without a human check, whose canonical domain is
/// `localhost:<port>`: the name an agent registering by a pinned key dials, so it answers the
/// `ServerIdentityChallenge` under that name. Bound on the first address `localhost` resolves
/// to. Returns the name and its key's fingerprint, which a member is handed out of band.
pub async fn start_server_named_localhost() -> (String, String) {
    start_server_named_localhost_taking("require_canonical").await
}

/// As [`start_server_named_localhost`], whose `registration_names` is `names` (`allow_legacy`
/// also takes an account registered with a typed password).
pub async fn start_server_named_localhost_taking(names: &str) -> (String, String) {
    let first = std::net::ToSocketAddrs::to_socket_addrs("localhost:0")
        .expect("resolve localhost")
        .next()
        .expect("localhost resolves to nothing");
    let addr = SocketAddr::new(first.ip(), get_free_port());
    let name = format!("localhost:{}", addr.port());
    let dir = sign_in_dir();
    let identity = pinned_identity_toml(&dir, &name, names);
    let fp = citadel_identity::fingerprint(&identity_key_of(&identity));
    let tail = sign_in_without_admission(&dir);
    start_native_server_on(addr, &tail, None, &identity).await;
    (name, fp)
}

/// The production server (PQ sign-in, no human check) with `extra_toml` and `identity` added.
pub async fn start_native_server_with_identity(extra_toml: &str, identity: &str) -> SocketAddr {
    let tail = extra_toml.to_owned() + "\n" + &sign_in_without_admission(&sign_in_dir());
    start_native_server_on(free_addr(), &tail, None, identity).await
}

/// The public key a server configured with `identity` (an `[identity]` section) signs with.
pub fn identity_key_of(identity: &str) -> citadel_identity::MlDsa65Pk {
    let parsed: toml::Value = toml::from_str(identity).expect("[identity]");
    let config: IdentityConfig = parsed["identity"].clone().try_into().expect("[identity]");
    let key = native_identity(Some(&config), 0).expect("the server's identity");
    key.key().public_key().clone()
}

async fn start_native_server_on(
    addr: SocketAddr,
    tail: &str,
    site_verify: Option<Arc<dyn SiteVerify>>,
    identity: &str,
) -> SocketAddr {
    assert!(
        std::env::var("WORKSPACE_BIND_ADDR").is_err(),
        "WORKSPACE_BIND_ADDR is set; the server would bind it instead of the test's port"
    );
    // The shipped `[documents]` limits, after `extra_toml`: a table takes every key after it.
    let config: ServerConfig = toml::from_str(&format!(
        "bind_addr = \"{addr}\"\nbackend = \"in-memory\"\nworkspace_master_password = \"a-test-master-password\"\nrequire_platform_terms = false\nsecure_links_per_member = 5\nsecure_links_pool = 0\nchat_documents_limit = 0\nchat_attachment_max_bytes = 0\nchat_attachment_max_files_per_node = 0\n{}\n{tail}\n{}\n{}\n{}\n{}\n{}\n{}\n{}",
        test_stun_servers_toml(),
        shipped_mailbox_toml(),
        shipped_ended_pairs_toml(),
        shipped_wake_toml(),
        crate::documents_test_utils::shipped_documents_section(),
        test_path_policy_toml(),
        TEST_ADVERTISE_TOML,
        identity
    ))
    .expect("config");
    tokio::spawn(async move {
        let result = match site_verify {
            Some(site_verify) => {
                citadel_workspace_server_kernel::run_server_with_site_verify(
                    config,
                    None,
                    site_verify,
                )
                .await
            }
            None => citadel_workspace_server_kernel::run_server_with_base_path(config, None).await,
        };
        // As a test ends, its runtime cancels the server's own tasks, and the server can see that
        // before its task is dropped: an end the test caused, not a server that died under it.
        // The SDK reports it as tokio's JoinError text. A panic here exits the process
        // (citadel_logging's hook), failing whichever test was finishing.
        if matches!(&result, Err(e) if e.to_string().ends_with("was cancelled")) {
            return;
        }
        panic!("the production server ended: {result:?}");
    });
    for _ in 0..200 {
        if TcpStream::connect(addr).is_ok() {
            return addr;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("the production server never listened on {addr}");
}
