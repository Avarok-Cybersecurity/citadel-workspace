//! `[ended_pairs]` in kernel.toml: how long, and how many, ended contact pairs the server keeps
//! per account, so a device can say who removed a contact. Every key is required and none may be
//! 0; a server without the table does not start (PCND). The record holds two account ids, who
//! ended the pair and when; no names.

use citadel_sdk::prelude::NetworkError;
use citadel_types::proto::EndedPairRetention;
use serde::Deserialize;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct EndedPairsConfig {
    /// How long a record is kept after its pair ended, in ms.
    pub retention_ms: u64,
    /// The most records one account keeps; the oldest go first.
    pub max_per_account: usize,
}

/// The retention `config` states, or why the server must not start.
pub fn resolve(config: Option<&EndedPairsConfig>) -> Result<EndedPairRetention, NetworkError> {
    let c = config.ok_or_else(|| {
        NetworkError::msg(
            "[ended_pairs] must be set in kernel.toml: retention_ms and max_per_account",
        )
    })?;
    if c.retention_ms == 0 || c.max_per_account == 0 {
        return Err(NetworkError::msg(
            "[ended_pairs] retention_ms and max_per_account must both be above 0: a server that \
             keeps no record could never say who removed a contact",
        ));
    }
    Ok(EndedPairRetention {
        max_age_ms: c.retention_ms,
        max_per_account: c.max_per_account,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_server_without_the_table_does_not_start() {
        assert!(resolve(None).is_err());
    }

    #[test]
    fn a_table_that_keeps_nothing_is_refused() {
        for (retention_ms, max_per_account) in [(0, 8), (1, 0)] {
            let config = EndedPairsConfig {
                retention_ms,
                max_per_account,
            };
            assert!(resolve(Some(&config)).is_err());
        }
    }

    #[test]
    fn a_full_table_is_the_retention() {
        let config = EndedPairsConfig {
            retention_ms: 5,
            max_per_account: 3,
        };
        let retention = resolve(Some(&config)).unwrap();
        assert_eq!((retention.max_age_ms, retention.max_per_account), (5, 3));
    }
}
