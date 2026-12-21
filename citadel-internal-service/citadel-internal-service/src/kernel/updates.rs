//! The agent's side of its updater (crate::updater): the seams only the running service can
//! fill — every window, the menu-bar app's stream, the sessions, the preferences store — and the
//! updater's life inside the service's.

use crate::kernel::conversations::kv::ConversationKv;
use crate::kernel::session_route::{deliver, Clients};
use crate::kernel::updates_handoff::{not_taken, MacAppHandoff, OnNotTaken, HANDOFF_TAKEN_WITHIN};
use crate::kernel::{CitadelWorkspaceService, Connection};
use crate::updater::attest::SigstoreVerifier;
use crate::updater::engine::{Engine, LOG_TARGET};
use crate::updater::github::GitHub;
use crate::updater::io::{
    Announcer, Installer, Io, Sessions, SettingsStore, WindowActivity, Windows,
};
use crate::updater::platform::{install_kind, plan};
use crate::updater::staging::FsStaging;
use crate::updater::{host, installer_for, release_key, version, UpdaterConfig};
use async_trait::async_trait;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, UpdateAvailable};
use citadel_sdk::logging::{error, info};
use citadel_sdk::prelude::Ratchet;
use semver::Version;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use uuid::Uuid;

pub use crate::kernel::store_keys::AUTO_INSTALL_KEY;

/// The configuration the shipped binary gave, and the engine once the service has started.
#[derive(Default)]
pub struct UpdatesSlot {
    pub(crate) config: Option<UpdaterConfig>,
    pub(crate) engine: OnceLock<Arc<Engine>>,
    /// What each connection last said of its windows (`UpdateSetActivity`).
    pub(crate) activity: Activity,
}

pub(crate) type Activity = Arc<parking_lot::RwLock<HashMap<Uuid, WindowActivity>>>;

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Check GitHub for newer agent releases, and install them as `config` allows.
    pub fn with_updater(mut self, config: UpdaterConfig) -> Self {
        self.updates = Arc::new(UpdatesSlot {
            config: Some(config),
            engine: OnceLock::new(),
            activity: Activity::default(),
        });
        self
    }
}

/// Runs the updater for the life of the service; pends forever when none is configured or it
/// could not start (it says why).
pub(crate) async fn run<T: IOInterface + Sync, R: Ratchet>(this: CitadelWorkspaceService<T, R>) {
    let Some(config) = this.updates.config.clone() else {
        return std::future::pending().await;
    };
    match engine_for(&this, &config) {
        Ok(engine) => {
            let engine = this.updates.engine.get_or_init(|| engine).clone();
            crate::updater::run(engine).await
        }
        Err(e) => {
            error!(target: LOG_TARGET, "the updater is off: {e}");
            std::future::pending().await
        }
    }
}

fn engine_for<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    config: &UpdaterConfig,
) -> Result<Arc<Engine>, String> {
    let current = version::running(&config.current_version)?;
    let facts = host::gather(config.launched_by_app)?;
    let kind = install_kind(&facts);
    let plan = plan(&kind, facts.os, facts.arch);
    info!(target: LOG_TARGET, "running {current} as {kind:?}: {plan:?}");
    let mac_app: Arc<dyn Installer> = Arc::new(MacAppHandoff::new(
        this.notices.clone(),
        HANDOFF_TAKEN_WITHIN,
        not_taken_recorder(this.updates.clone(), config.current_version.clone()),
    ));
    let io = Io {
        source: Arc::new(GitHub::new(&config.current_version)?),
        verifier: Arc::new(SigstoreVerifier::new()?),
        staging: Arc::new(FsStaging::new(config.cache_dir.clone())),
        installer: installer_for(config, &kind, &plan, mac_app),
        announcer: Arc::new(Everyone(this.tx_to_localhost_clients.clone())),
        settings: Arc::new(KvSettings(Box::new(this.clone()))),
        windows: Arc::new(ReportingWindows {
            activity: this.updates.activity.clone(),
            clients: this.tx_to_localhost_clients.clone(),
        }),
        sessions: Arc::new(HeldSessions(this.server_connection_map.clone())),
        release_key: release_key::RELEASE_PUBLIC_KEY.into(),
        now: unix_now,
    };
    Ok(Arc::new(Engine::new(current, plan, io)))
}

/// Records on the engine, once it runs, that the menu-bar app did not take a handoff.
fn not_taken_recorder(slot: Arc<UpdatesSlot>, current: String) -> OnNotTaken {
    Arc::new(move |version: &Version| {
        if let Some(engine) = slot.engine.get() {
            let why = not_taken(version, &current, HANDOFF_TAKEN_WITHIN);
            engine.install_failed(&version.to_string(), &why);
        }
    })
}

fn unix_now() -> u64 {
    web_time::SystemTime::now()
        .duration_since(web_time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Every window, signed in or not: an update is the agent's, not a session's.
struct Everyone(Clients);

impl Announcer for Everyone {
    fn announce(&self, update: &UpdateAvailable) {
        let all: Vec<_> = self.0.read().keys().copied().collect();
        deliver(
            &self.0,
            &all,
            InternalServiceResponse::UpdateAvailable(update.clone()),
        );
    }
}

/// The open connections' last reports. A closed connection's report is forgotten here, on
/// read: its windows are gone, so they have nothing left to lose.
pub(crate) struct ReportingWindows {
    pub(crate) activity: Activity,
    pub(crate) clients: Clients,
}

impl Windows for ReportingWindows {
    fn activity(&self) -> Vec<WindowActivity> {
        let open = self.clients.read();
        let mut activity = self.activity.write();
        activity.retain(|connection, _| open.contains_key(connection));
        activity.values().copied().collect()
    }
}

/// The agent's session map: every account signed in through it.
struct HeldSessions<R: Ratchet>(Arc<parking_lot::RwLock<HashMap<u64, Connection<R>>>>);

impl<R: Ratchet> Sessions for HeldSessions<R> {
    fn held(&self) -> usize {
        self.0.read().len()
    }
}

/// The setting in the agent's key-value store, beside the per-account mutes.
struct KvSettings(Box<dyn ConversationKv>);

#[async_trait]
impl SettingsStore for KvSettings {
    async fn auto_install(&self) -> Result<Option<bool>, String> {
        let value = self.0.get(AUTO_INSTALL_KEY).await?;
        Ok(value.and_then(|v| v.first().map(|b| *b == 1)))
    }

    async fn set_auto_install(&self, on: bool) -> Result<(), String> {
        self.0.set(AUTO_INSTALL_KEY, vec![u8::from(on)]).await
    }
}

#[cfg(test)]
#[path = "updates_tests.rs"]
mod tests;
