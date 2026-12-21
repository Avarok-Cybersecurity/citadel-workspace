//! A peer of the lab: registers its account, waits until all three exist (a peer registration
//! needs its target's account), then signs in again and links with the other two.

use crate::{env, judge, scenario, username, Account, Lab, Role, Turn};
use citadel_io::tokio;
use citadel_sdk::prefabs::client::peer_connection::PeerConnectionKernel;
use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::volunteer_relay::{
    NodeSettings, PeerRelayUse, RelayScope, VolunteerLimits, VolunteerRelayConfig,
};
use citadel_sdk::prelude::*;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const NAMES: [&str; 3] = ["a", "b", "c"];
/// Lab bound: three containers starting together register within seconds.
const ALL_REGISTERED_WITHIN: Duration = Duration::from_secs(120);

fn err(e: impl std::fmt::Display) -> NetworkError {
    NetworkError::msg(e.to_string())
}

/// What a node volunteers: everything, calls included (the lab's call must be able to move onto
/// it), when this run volunteers and the node is B; nothing otherwise. Every node lets its own
/// connections use a volunteer.
pub fn settings(volunteers: bool) -> Result<NodeSettings, NetworkError> {
    let volunteer = if volunteers {
        let idle = Duration::from_secs(60);
        let scope = RelayScope::SameWorkspace;
        VolunteerRelayConfig::new(VolunteerLimits::DEFAULTS, PathClasses::ALL, scope, idle, 4)
            .map_err(|e| err(format!("{e:?}")))?
    } else {
        VolunteerRelayConfig::DISABLED
    };
    Ok(NodeSettings {
        volunteer,
        use_policy: PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
        relay_only: false,
    })
}

/// What a kernel's closure ended with. A node's own result is Ok once its kernel shuts down even
/// when the closure failed, so the verdict is read from here, and a closure that never ran fails.
#[derive(Clone, Default)]
struct Slot(Arc<Mutex<Option<Result<(), String>>>>);

impl Slot {
    fn set(&self, outcome: &Result<(), NetworkError>) {
        let outcome = outcome.as_ref().map(|_| ()).map_err(|e| e.to_string());
        *self.0.lock().expect("the outcome slot") = Some(outcome);
    }

    fn verdict(&self, what: &str) -> Result<(), NetworkError> {
        match self.0.lock().expect("the outcome slot").take() {
            Some(Ok(())) => Ok(()),
            Some(Err(why)) => Err(err(why)),
            None => Err(err(format!("{what} never finished"))),
        }
    }
}

/// Runs a peer node on the account's own store to its end, and returns its closure's outcome.
async fn drive<K: NetKernel<StackedRatchet>>(
    lab: &Lab,
    account: &Account,
    kernel: K,
    slot: &Slot,
    what: &str,
) -> Result<(), NetworkError> {
    let backend = BackendType::Filesystem(account.state_dir.clone());
    lab.builder(NodeType::Peer, backend)?
        .with_p2p_kex_identity(crate::identity::port())
        .build(kernel)
        .map_err(err)?
        .await?;
    slot.verdict(what)
}

async fn register(lab: &Lab, account: &Account) -> Result<(), NetworkError> {
    let settings = DefaultServerConnectionSettingsBuilder::credentialed_registration(
        lab.server.as_str(),
        username(&account.name),
        username(&account.name),
        account.password.as_str(),
        CertVerification::SelfSignedAccepted,
    )
    .build()?;
    let slot = Slot::default();
    let registered = slot.clone();
    let kernel = SingleClientServerConnectionKernel::new(settings, |conn| async move {
        registered.set(&Ok(()));
        conn.remote.shutdown_kernel().await
    });
    drive(lab, account, kernel, &slot, "the registration").await
}

async fn all_registered(account: &Account) -> Result<(), NetworkError> {
    tokio::fs::write(account.sync_dir.join(&account.name), b"registered").await?;
    let deadline = tokio::time::Instant::now() + ALL_REGISTERED_WITHIN;
    while !NAMES.iter().all(|n| account.sync_dir.join(n).exists()) {
        if tokio::time::Instant::now() >= deadline {
            return Err(err("not every lab account registered in time"));
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Ok(())
}

fn turn() -> Result<TurnRelayConfig, NetworkError> {
    let turn = Turn {
        url: env("TURN_URL"),
        user: env("TURN_USER"),
        password: env("TURN_PASSWORD"),
    };
    let server = TurnServerCredential::new(&turn.url, &turn.user, &turn.password, None)
        .map_err(|e| err(format!("{e:?}")))?;
    Ok(TurnRelayConfig::new(vec![server], TurnPolicy::Fallback))
}

/// The two links this node makes: the call between A and C (TURN, made for a call) and a plain
/// link with each other node.
fn links(account: &Account, role: Role) -> Result<PeerConnectionSetupAggregator, NetworkError> {
    let mut links = PeerConnectionSetupAggregator::default();
    for other in NAMES.iter().filter(|n| **n != account.name) {
        let mut link = links
            .with_peer_custom(username(other))
            .ensure_registered()
            .with_udp_mode(UdpMode::Enabled);
        if matches!(role, Role::End { .. }) && *other != "b" {
            link = link
                .with_turn_config(turn()?)
                .with_connect_intent(TrafficClass::Unreliable);
        }
        links = link.add();
    }
    Ok(links)
}

pub async fn run(lab: &Lab, account: &Account) -> Result<(), NetworkError> {
    register(lab, account).await?;
    all_registered(account).await?;
    let login = DefaultServerConnectionSettingsBuilder::credentialed_login(
        lab.server.as_str(),
        username(&account.name),
        account.password.as_str(),
        CertVerification::SelfSignedAccepted,
    )
    .build()?;
    let (role, mode) = (lab.role, lab.mode);
    let slot = Slot::default();
    let played = slot.clone();
    let kernel = PeerConnectionKernel::new(
        login,
        links(account, role)?,
        move |mut results, conn| async move {
            let outcome = async {
                let volunteers = role == Role::Volunteer && mode == judge::Mode::Volunteer;
                conn.remote
                    .set_volunteer_relay(conn.cid, settings(volunteers)?, None)
                    .await?;
                let mut peers = HashMap::new();
                while peers.len() < NAMES.len() - 1 {
                    let peer = results
                        .recv()
                        .await
                        .ok_or_else(|| err("the peer links ended"))??;
                    let name = peer.remote.target_username().map(str::to_owned);
                    peers.insert(name.ok_or_else(|| err("a link without a username"))?, peer);
                }
                scenario::play(role, mode, conn.cid, &conn.remote, peers).await
            }
            .await;
            played.set(&outcome);
            let _ = conn.remote.shutdown_kernel().await;
            outcome
        },
    );
    drive(lab, account, kernel, &slot, "the scenario").await
}
