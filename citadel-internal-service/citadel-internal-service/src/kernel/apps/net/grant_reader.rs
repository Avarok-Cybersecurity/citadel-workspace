//! The grant answers as a session's reader hands them on (kernel/c2s_reader.rs): read into the
//! cache, with whoever holds something on the server's earlier word told when it may no longer
//! hold.

use super::grants::{FrameRead, GrantCache};
use std::sync::Arc;

/// Told that what the server said about a member's installs may no longer hold. Called on the
/// receive path, so it must not block.
pub(crate) trait InstallsWatch: Send + Sync {
    fn installs_changed(&self, cid: u64);
}

pub(crate) struct GrantReader {
    cache: Arc<GrantCache>,
    watch: Arc<dyn InstallsWatch>,
}

impl GrantReader {
    pub(crate) fn new(cache: Arc<GrantCache>, watch: Arc<dyn InstallsWatch>) -> Self {
        Self { cache, watch }
    }

    /// Whether the frame goes on to the session's windows.
    pub(crate) fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool {
        let read = self.cache.on_server_frame(cid, frame);
        if read == FrameRead::InstallsChanged {
            self.watch.installs_changed(cid);
        }
        read != FrameRead::Kept
    }

    /// The link came up; a change while it was down was told to nobody.
    pub(crate) fn link_up(&self, cid: u64) {
        self.cache.link_up(cid);
        self.watch.installs_changed(cid);
    }
}
