//! Which resumes of a parked peer link a server routes (reattach v3, P2P.md §6.3).

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Arc;

/// A server's setting for a resume it cannot vouch for: one presented to a session it did not
/// tell to hold the link.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HeldResumes {
    /// Such a resume is routed only between two ends that settle a crossing of two resumes
    /// themselves, and is otherwise refused, so that the pair links again by a key exchange.
    Vouched,
    /// Every resume is routed.
    Always,
}

/// A server's setting, which whoever runs the server may change while it runs. Every clone reads
/// and writes the same value.
#[derive(Clone, Debug)]
pub struct HeldResumesSwitch(Arc<AtomicU8>);

impl HeldResumesSwitch {
    pub fn new(setting: HeldResumes) -> Self {
        Self(Arc::new(AtomicU8::new(setting as u8)))
    }

    pub fn get(&self) -> HeldResumes {
        if self.0.load(Ordering::SeqCst) == HeldResumes::Vouched as u8 {
            HeldResumes::Vouched
        } else {
            HeldResumes::Always
        }
    }

    pub fn set(&self, setting: HeldResumes) {
        self.0.store(setting as u8, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_is_read_by_every_clone_in_both_directions() {
        let switch = HeldResumesSwitch::new(HeldResumes::Always);
        let other = switch.clone();
        assert_eq!(other.get(), HeldResumes::Always);
        switch.set(HeldResumes::Vouched);
        assert_eq!(other.get(), HeldResumes::Vouched);
        other.set(HeldResumes::Always);
        assert_eq!(switch.get(), HeldResumes::Always);
    }

    #[test]
    fn the_setting_is_written_in_one_word() {
        #[derive(Deserialize)]
        struct Line {
            route: HeldResumes,
        }
        let read = |text: &str| toml_like(text).map(|line: Line| line.route);
        assert_eq!(read("vouched"), Some(HeldResumes::Vouched));
        assert_eq!(read("always"), Some(HeldResumes::Always));
        assert_eq!(read("sometimes"), None);
    }

    fn toml_like<L: for<'de> Deserialize<'de>>(word: &str) -> Option<L> {
        serde_json::from_str(&format!("{{\"route\":\"{word}\"}}")).ok()
    }
}
