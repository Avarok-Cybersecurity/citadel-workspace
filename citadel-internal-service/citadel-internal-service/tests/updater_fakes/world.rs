//! The recorders for what would restart the agent, and the world a test runs in.

use super::staging::ReadsVersion;
use super::{release_public_key, FakeSource, FakeVerifier, RELEASE_SEED};
use async_trait::async_trait;
use citadel_internal_service::updater::engine::Engine;
use citadel_internal_service::updater::io::*;
use citadel_internal_service::updater::launch_settings::ASSET_NAME as LAUNCH_ASSET;
use citadel_internal_service::updater::platform::Plan;
use citadel_internal_service::updater::staging::FsStaging;
use citadel_internal_service_types::UpdateAvailable;
use parking_lot::Mutex;
use semver::Version;
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[derive(Default)]
pub struct Recorder {
    pub installs: Mutex<Vec<(PathBuf, String)>>,
    pub announced: Mutex<Vec<UpdateAvailable>>,
    pub auto: Mutex<Option<bool>>,
    pub windows: Mutex<Vec<WindowActivity>>,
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

/// The windows' reports the engine reads, at the fixture clock `NOW`.
pub struct OpenWindows(Arc<Recorder>);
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

/// The fixture clock, in seconds since the Unix epoch.
pub const NOW: u64 = 1_790_000_000;

/// The launch settings every fixture release carries: one setting, as the identity release's.
pub const LAUNCH: &str = r#"{"v":1,"settings":{"--identity-unlock-idle-secs":"900"}}"#;

pub struct World {
    pub engine: Engine,
    pub source: Arc<FakeSource>,
    pub windows: OpenWindows,
    pub agent_script: String,
    /// What `Io::release_key` is in the engines `rebuild` and `engine_for` make: the fixture
    /// release key unless a test sets another.
    pub release_key: String,
    recorder: Arc<Recorder>,
    plan: Plan,
    runs_agent: bool,
    dir: tempfile::TempDir,
}

/// A release-shaped tarball holding `./citadel-agent`, a script printing `prints`.
fn tarball(dir: &Path, script: &str) -> Vec<u8> {
    let src = dir.join("src");
    std::fs::create_dir_all(&src).unwrap();
    std::fs::write(src.join("citadel-agent"), script).unwrap();
    std::fs::write(src.join("README.md"), "readme").unwrap();
    let out = dir.join("fixture.tar.gz");
    let ok = std::process::Command::new("tar")
        .arg("-czf")
        .arg(&out)
        .arg("-C")
        .arg(&src)
        .args(["./citadel-agent", "./README.md"])
        .status()
        .unwrap()
        .success();
    assert!(ok);
    std::fs::read(out).unwrap()
}

impl World {
    /// The staged agent is run where it can be (unix) and read elsewhere (staging.rs).
    pub fn new(tag: &str, plan: Plan, prints: &str) -> Self {
        Self::with(tag, plan, prints, cfg!(unix))
    }

    /// The staged agent's version is read, not run, on every host.
    pub fn reading_versions(tag: &str, plan: Plan, prints: &str) -> Self {
        Self::with(tag, plan, prints, false)
    }

    fn with(tag: &str, plan: Plan, prints: &str, runs_agent: bool) -> Self {
        Self::with_script(
            tag,
            plan,
            &format!("#!/bin/sh\necho '{prints}'\n"),
            runs_agent,
        )
    }

    /// The release's agent is `agent_script`, its `citadel-agent-launch.json` is `LAUNCH`.
    pub fn with_script(tag: &str, plan: Plan, agent_script: &str, runs_agent: bool) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let agent_script = agent_script.to_string();
        let payload = tarball(dir.path(), &agent_script);
        let names = [
            "citadel-agent-linux-x64.tar.gz",
            "citadel-agent-linux-x64.deb",
            "Citadel-Agent.dmg",
            "Citadel-Agent-x64.msi",
        ];
        let source = Arc::new(FakeSource::new(tag, &names, &payload));
        source.publish_signed(&RELEASE_SEED, LAUNCH_ASSET, LAUNCH.as_bytes());
        let recorder = Arc::new(Recorder::default());
        let release_key = release_public_key();
        let mut world = Self {
            engine: Engine::new(
                Version::new(0, 0, 0),
                plan.clone(),
                io(&source, &recorder, dir.path(), runs_agent, &release_key),
            ),
            release_key,
            windows: OpenWindows(recorder.clone()),
            source,
            agent_script,
            recorder,
            plan,
            runs_agent,
            dir,
        };
        world.engine = world.rebuild();
        world
    }

    /// A fresh engine over the same server, recorders and directory.
    pub fn rebuild(&self) -> Engine {
        let io = io(
            &self.source,
            &self.recorder,
            self.dir.path(),
            self.runs_agent,
            &self.release_key,
        );
        Engine::new(Version::new(0, 8, 8), self.plan.clone(), io)
    }

    /// An engine over this world, but with `plan` and `installer`: the production ones a
    /// host's facts select (updater::platform, updater::installer_for).
    pub fn engine_for(&self, plan: Plan, installer: Arc<dyn Installer>) -> Engine {
        let mut io = io(
            &self.source,
            &self.recorder,
            self.dir.path(),
            self.runs_agent,
            &self.release_key,
        );
        io.installer = installer;
        Engine::new(Version::new(0, 8, 8), plan, io)
    }

    pub fn announced(&self) -> Vec<UpdateAvailable> {
        self.recorder.announced.lock().clone()
    }
    /// The recorder, as an installer (the menu-bar app's seam, in tests/updater_platforms.rs).
    pub fn recorder(&self) -> Arc<Recorder> {
        self.recorder.clone()
    }
    pub fn installed(&self) -> Vec<(PathBuf, String)> {
        self.recorder.installs.lock().clone()
    }
    /// Where this world keeps what a test writes beside it.
    pub fn dir(&self) -> &Path {
        self.dir.path()
    }
    pub fn staged_dir_exists(&self, version: &str) -> bool {
        self.dir.path().join("cache").join(version).exists()
    }
    /// Where the watchdog records that `version` was rolled back.
    pub fn failed_marker(&self, version: &str) -> PathBuf {
        FsStaging::failed_marker(&self.dir.path().join("cache"), version)
    }
}

fn io(
    source: &Arc<FakeSource>,
    recorder: &Arc<Recorder>,
    dir: &Path,
    runs_agent: bool,
    release_key: &str,
) -> Io {
    let staging = FsStaging::new(dir.join("cache"));
    let staging: Arc<dyn Staging> = if runs_agent {
        Arc::new(staging)
    } else {
        Arc::new(ReadsVersion(staging))
    };
    Io {
        source: source.clone(),
        verifier: Arc::new(FakeVerifier),
        staging,
        installer: recorder.clone(),
        announcer: recorder.clone(),
        settings: recorder.clone(),
        windows: recorder.clone(),
        release_key: release_key.into(),
        now: || NOW,
    }
}
