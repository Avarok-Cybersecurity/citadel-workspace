//! A workspace server with post-quantum sign-in, and an agent to sign in to it through.
//!
//! Each server gets a fresh OPRF seed and the Argon2id floor the SDK accepts, so a password
//! sign-in costs the client one floor-strength hash. The server's own Argon2 settings are
//! poisoned (zero lanes), as in the SDK's suites: a post-quantum server never runs Argon2, and
//! if it tried, these tests would fail.

use crate::node_settings::TestNode;
use crate::{server_test_node_skip_cert_verification, test_backend, test_stun_servers};
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::SERVER_RECONNECT;
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use citadel_user::auth::pq::admission::{
    AdmissionChallenge, AdmissionContext, AdmissionPolicy, AdmissionRefusal, AdmissionToken,
};
use citadel_user::auth::pq::oprf::OprfSeed;
use citadel_user::auth::pq::record::KsfParams;
use citadel_user::auth::pq::server::PqAuthServerSettings;
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;
use uuid::Uuid;

pub const PASSWORD: &str = "correct horse battery";
/// The WebAuthn credential id of the tests' security key.
pub const CRED: &[u8] = b"yubikey-5-credential";
/// The relying party the tests' server scopes its security keys to.
pub const RP_ID: &str = "localhost";

/// Which sign-in the server runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Server {
    PostQuantum,
    /// As `PostQuantum`, holding no session whose link drops (`server_info_holding_no_session`):
    /// a dropped session is signed in again by the agent's reconnect.
    PostQuantumHoldingNoSession,
}

/// Spawns the server and returns where it listens.
pub fn spawn_server(kind: Server) -> SocketAddr {
    spawn(kind, None)
}

/// A post-quantum server that requires an admission token for every fresh sign-in and
/// registration, and admits exactly `GOOD_TOKEN`: a stand-in for Turnstile.
pub fn spawn_guarded_server() -> SocketAddr {
    spawn(Server::PostQuantum, Some(turnstile()))
}

/// The guarded server's admission policy, for a test server built some other way.
pub fn turnstile() -> Arc<dyn AdmissionPolicy> {
    Arc::new(Turnstile)
}

pub const GOOD_TOKEN: &str = "turnstile-ok";

/// The check the guarded server's `admission_required` refusal publishes (public values).
pub const SITE_KEY: &str = "1x00000000000000000000AA";
pub const IDENTITY: &str = "test-workspace";

struct Turnstile;

#[citadel_sdk::async_trait]
impl AdmissionPolicy for Turnstile {
    async fn admit(&self, ctx: AdmissionContext) -> Result<(), AdmissionRefusal> {
        match ctx.token.as_ref().map(AdmissionToken::as_str) {
            None => Err(AdmissionRefusal::Required(Some(
                AdmissionChallenge::turnstile(SITE_KEY, Some(IDENTITY.to_string())),
            ))),
            Some(GOOD_TOKEN) => Ok(()),
            Some(_) => Err(AdmissionRefusal::Failed("invalid-input-response".into())),
        }
    }

    // As the tenant server sets it: longer than the agent's whole reconnect window, so a
    // reconnect after the server ended the session is not asked either.
    fn resume_grace(&self) -> std::time::Duration {
        std::time::Duration::from_secs(900)
    }
}

/// What every test server runs: post-quantum sign-in, which issues the recovery phrase the agent
/// requires of a registration (requests/register.rs). A fresh OPRF seed per server.
pub fn pq_server_misc() -> ServerMiscSettings {
    let settings = PqAuthServerSettings::new(
        OprfSeed::generate(),
        KsfParams::FLOOR,
        ThrottlePolicy::RECOMMENDED,
    )
    .and_then(|settings| settings.with_security_key_rp_id(RP_ID))
    .expect("the floor parameters and the relying party are accepted");
    ServerMiscSettings {
        pq_sign_in: Some(settings),
        ..Default::default()
    }
}

fn spawn(kind: Server, admission: Option<Arc<dyn AdmissionPolicy>>) -> SocketAddr {
    let (node, addr) = server_test_node_skip_cert_verification(
        EmptyKernel::<StackedRatchet>::default(),
        |builder| {
            let _ = builder
                .with_server_misc_settings(ServerMiscSettings {
                    admission,
                    ..pq_server_misc()
                })
                .with_server_argon_settings(ArgonDefaultServerSettings {
                    lanes: 0,
                    ..Default::default()
                });
            if kind == Server::PostQuantumHoldingNoSession {
                let _ = builder.with_link_manager(LinkManagerMode::Legacy);
            }
        },
    );
    drop(tokio::spawn(node));
    addr
}

/// Spawns an agent with a fresh store and returns its localhost address. A window can open it
/// at once: the socket is bound before this returns, and opening waits for the greeting.
pub async fn spawn_agent() -> Result<SocketAddr, Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", crate::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        SERVER_RECONNECT,
        crate::test_transfers(),
        crate::test_launcher(),
        crate::TEST_SERVER_CERTIFICATE,
        crate::test_tenant_hosts(),
    )
    .await?;
    let node = test_stun_servers()
        .apply(&mut NodeBuilder::<StackedRatchet>::default())
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_backend(test_backend())
        .with_node_type(NodeType::Peer)
        .with_insecure_skip_cert_verification()
        .as_test_agent(&kernel)
        .build(kernel)?;
    drop(tokio::spawn(node));
    Ok(bind)
}

pub fn username(tag: &str) -> String {
    format!("{tag}.{}", &Uuid::new_v4().to_string()[..8])
}
