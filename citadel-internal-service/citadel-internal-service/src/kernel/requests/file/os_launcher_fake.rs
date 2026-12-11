//! A launcher that starts nothing and records what it was asked (tests only).

use super::os_launcher::OsLauncher;
use parking_lot::Mutex;
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Launch {
    Open(PathBuf),
    Reveal(PathBuf),
}

#[derive(Default)]
pub(crate) struct RecordingLauncher {
    calls: Mutex<Vec<Launch>>,
    /// When set, every launch is recorded and then reported as failed.
    fails: bool,
}

impl RecordingLauncher {
    pub(crate) fn failing() -> Self {
        Self {
            calls: Mutex::default(),
            fails: true,
        }
    }

    pub(crate) fn calls(&self) -> Vec<Launch> {
        self.calls.lock().clone()
    }

    fn record(&self, launch: Launch) -> Result<(), String> {
        self.calls.lock().push(launch);
        if self.fails {
            Err("the test's launcher refuses".into())
        } else {
            Ok(())
        }
    }
}

impl OsLauncher for RecordingLauncher {
    fn open(&self, path: &Path) -> Result<(), String> {
        self.record(Launch::Open(path.to_path_buf()))
    }
    fn reveal(&self, path: &Path) -> Result<(), String> {
        self.record(Launch::Reveal(path.to_path_buf()))
    }
}

/// For a service under test that never acts on a received file.
pub(crate) fn recording() -> Arc<dyn OsLauncher> {
    Arc::new(RecordingLauncher::default())
}
