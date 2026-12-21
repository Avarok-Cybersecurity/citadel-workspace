//! The recorders for what would restart the agent: installs, announcements, the setting, the
//! windows' reports and the accounts signed in.

use super::world::NOW;
use async_trait::async_trait;
use citadel_internal_service::updater::io::*;
use citadel_internal_service_types::UpdateAvailable;
use parking_lot::Mutex;
use semver::Version;
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Default)]
pub struct Recorder {
    pub installs: Mutex<Vec<(PathBuf, String)>>,
    pub announced: Mutex<Vec<UpdateAvailable>>,
    pub auto: Mutex<Option<bool>>,
    pub windows: Mutex<Vec<WindowActivity>>,
    pub sessions: Mutex<usize>,
}

impl Installer for Recorder {
    fn can_install(&self, _staged: &Staged) -> Result<(), String> {
        Ok(())
    }
    fn install(&self, staged: &Staged, version: &Version) -> Result<(), String> {
        self.installs
            .lock()
            .push((staged.path.clone(), version.to_string()));
        Ok(())
    }
}
impl Announcer for Recorder {
    fn announce(&self, update: &UpdateAvailable) {
        self.announced.lock().push(update.clone());
    }
}
#[async_trait]
impl SettingsStore for Recorder {
    async fn auto_install(&self) -> Result<Option<bool>, String> {
        Ok(*self.auto.lock())
    }
    async fn set_auto_install(&self, on: bool) -> Result<(), String> {
        *self.auto.lock() = Some(on);
        Ok(())
    }
}
impl Windows for Recorder {
    fn activity(&self) -> Vec<WindowActivity> {
        self.windows.lock().clone()
    }
}

impl Sessions for Recorder {
    fn held(&self) -> usize {
        *self.sessions.lock()
    }
}

/// The windows' reports the engine reads, at the fixture clock `NOW`.
pub struct OpenWindows(pub(super) Arc<Recorder>);
impl OpenWindows {
    /// One window used `used_ms_ago` before `NOW` that reported half a minute ago.
    pub fn one(&self, used_ms_ago: u64, busy: bool) {
        *self.0.windows.lock() = vec![WindowActivity {
            idle_since_ms: NOW * 1000 - used_ms_ago,
            busy,
            reported_at: NOW - 30,
        }];
    }
    /// One window in use right now.
    pub fn in_use(&self) {
        self.one(0, false);
    }
    /// Every window has been untouched for the whole quiet period.
    pub fn away(&self) {
        self.one(
            citadel_internal_service::updater::policy::QUIET_FOR_MS,
            false,
        );
    }
}
