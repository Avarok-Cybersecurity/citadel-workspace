//! `[peer_exchanges]` in kernel.toml: how long a key exchange between two members may wait for
//! its next message before the server ends it on both sides, so that the pair can connect again.
//! `refuse_unanswered_after_seconds = 0` leaves every exchange to the members' apps.
//!
//! A kernel.toml without the table is one written before the setting existed, and its server
//! ends an exchange after [`WITHOUT_THE_TABLE`], as the shipped kernel.toml states. A table that
//! is present states the number.

use serde::Deserialize;
use std::time::Duration;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PeerExchangesConfig {
    pub refuse_unanswered_after_seconds: u64,
}

/// What a server whose kernel.toml has no `[peer_exchanges]` does. An app answers an exchange
/// on its own within a second or two; a browser page in the background may take a minute.
pub const WITHOUT_THE_TABLE: PeerExchangesConfig = PeerExchangesConfig {
    refuse_unanswered_after_seconds: 120,
};

/// How long an exchange may wait, by `config` or [`WITHOUT_THE_TABLE`]; `None` when the server
/// leaves it to the members' apps.
pub fn resolve(config: Option<&PeerExchangesConfig>) -> Option<Duration> {
    let seconds = config
        .unwrap_or(&WITHOUT_THE_TABLE)
        .refuse_unanswered_after_seconds;
    (seconds > 0).then(|| Duration::from_secs(seconds))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(toml: &str) -> Option<Option<Duration>> {
        let config = toml::from_str::<PeerExchangesConfig>(toml).ok()?;
        Some(resolve(Some(&config)))
    }

    #[test]
    fn a_server_without_the_table_ends_an_exchange_after_two_minutes() {
        assert_eq!(resolve(None), Some(Duration::from_secs(120)));
    }

    #[test]
    fn the_table_states_the_seconds_and_zero_is_never() {
        let after = "refuse_unanswered_after_seconds";
        assert_eq!(
            read(&format!("{after} = 90")),
            Some(Some(Duration::from_secs(90)))
        );
        assert_eq!(read(&format!("{after} = 0")), Some(None));
        assert_eq!(read(&format!("{after} = -1")), None);
        assert_eq!(read(""), None);
        assert_eq!(read(&format!("{after} = 90\nother = 1")), None);
    }
}
