//! `[peer_resumes]` in kernel.toml: which resumes of a parked peer link the server routes.
//! `route = "vouched"` routes a resume to a session this server told to hold the link, and
//! between two ends that settle a crossing of two resumes themselves; any other resume is refused
//! and that pair links again by a key exchange. `route = "always"` routes every resume.
//!
//! A kernel.toml without the table is one written before the setting existed, and its server
//! routes as `"vouched"`: the owner's decision (2026-12-26), stated in the shipped kernel.toml.
//! A table that is present states `route`, as one of the two.

use citadel_types::proto::{HeldResumes, HeldResumesSwitch};
use serde::Deserialize;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PeerResumesConfig {
    pub route: HeldResumes,
}

/// What a server whose kernel.toml has no `[peer_resumes]` does.
pub const WITHOUT_THE_TABLE: HeldResumes = HeldResumes::Vouched;

/// The setting `config` states, or [`WITHOUT_THE_TABLE`], behind the handle that changes it
/// while the server runs.
pub fn resolve(config: Option<&PeerResumesConfig>) -> HeldResumesSwitch {
    HeldResumesSwitch::new(config.map_or(WITHOUT_THE_TABLE, |config| config.route))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(toml: &str) -> Option<HeldResumes> {
        let config = toml::from_str::<PeerResumesConfig>(toml).ok()?;
        Some(resolve(Some(&config)).get())
    }

    #[test]
    fn a_server_without_the_table_routes_only_the_resumes_it_vouches_for() {
        assert_eq!(resolve(None).get(), HeldResumes::Vouched);
    }

    #[test]
    fn the_table_states_one_of_two_settings() {
        assert_eq!(read("route = \"vouched\""), Some(HeldResumes::Vouched));
        assert_eq!(read("route = \"always\""), Some(HeldResumes::Always));
        assert_eq!(read("route = \"sometimes\""), None);
        assert_eq!(read(""), None);
        assert_eq!(read("route = \"always\"\nother = 1"), None);
    }
}
