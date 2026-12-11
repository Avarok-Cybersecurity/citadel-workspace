//! The direct-path policy the agent hands the SDK: when a direct P2P route earns traffic, and
//! when it is demoted to the server relay.
//!
//! There is no default, here or in the SDK, whose `NodeBuilder::build` refuses a node without a
//! policy. The installed agent takes it on [`DIRECT_PATH_FLAG`] (or [`DIRECT_PATH_ENV`]); its
//! installers and the setup page ship the SDK's production values. The in-page agent takes the
//! same three fields in its JSON config.

use citadel_sdk::prelude::DirectPathPolicy;
use std::time::Duration;

/// The environment variable that overrides [`DIRECT_PATH_FLAG`].
pub const DIRECT_PATH_ENV: &str = "INTERNAL_SERVICE_DIRECT_PATH";
/// The command-line flag the binaries accept the policy on.
pub const DIRECT_PATH_FLAG: &str = "--direct-path";

const FIELDS: [&str; 3] = ["probe_interval_ms", "probe_timeout_ms", "ack_timeout_ms"];

/// Resolve the policy from env + CLI. Env wins, as for the STUN servers, so a docker operator
/// can change it without rebuilding. Empty strings are unset.
pub fn resolve(env_spec: Option<&str>, cli_spec: Option<&str>) -> Result<DirectPathPolicy, String> {
    let spec = env_spec
        .filter(|s| !s.is_empty())
        .or(cli_spec.filter(|s| !s.is_empty()))
        .ok_or_else(|| {
            format!(
                "no direct-path policy configured. Pass {DIRECT_PATH_FLAG} (or set \
                 {DIRECT_PATH_ENV}), e.g. \
                 \"probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000\"."
            )
        })?;
    parse(spec).map_err(|why| format!("invalid {DIRECT_PATH_FLAG}: {why}"))
}

/// Parse `probe_interval_ms=N,probe_timeout_ms=N,ack_timeout_ms=N`: each field exactly once, in
/// any order, and a policy the SDK accepts.
pub fn parse(spec: &str) -> Result<DirectPathPolicy, String> {
    let mut values: [Option<u64>; 3] = [None; 3];
    for entry in spec.split(',').map(str::trim) {
        let (key, value) = entry
            .split_once('=')
            .ok_or_else(|| format!("{entry:?} is not field=milliseconds"))?;
        let slot = FIELDS
            .iter()
            .position(|field| *field == key.trim())
            .ok_or_else(|| format!("unknown field {key:?}; expected {FIELDS:?}"))?;
        if values[slot].is_some() {
            return Err(format!("{key:?} given twice"));
        }
        let ms = value
            .trim()
            .parse::<u64>()
            .map_err(|_| format!("{key:?} is not a whole number of milliseconds: {value:?}"))?;
        values[slot] = Some(ms);
    }
    let field = |slot: usize| {
        values[slot]
            .map(Duration::from_millis)
            .ok_or_else(|| format!("missing {:?}", FIELDS[slot]))
    };
    DirectPathPolicy::new(field(0)?, field(1)?, field(2)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONSERVATIVE: &str = "probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000";

    #[test]
    fn the_shipped_values_are_the_sdks_production_policy() {
        assert_eq!(
            parse(CONSERVATIVE),
            Ok(citadel_sdk::prelude::PRODUCTION_DIRECT_PATH_POLICY)
        );
        assert_eq!(
            parse("ack_timeout_ms=10000, probe_interval_ms=2000 ,probe_timeout_ms=10000"),
            Ok(DirectPathPolicy::CONSERVATIVE),
            "order and spacing do not matter"
        );
    }

    #[test]
    fn the_policy_is_required() {
        for (env, cli) in [(None, None), (Some(""), Some(""))] {
            let err = resolve(env, cli).unwrap_err();
            assert!(
                err.contains(DIRECT_PATH_FLAG) && err.contains(DIRECT_PATH_ENV),
                "{err}"
            );
        }
    }

    #[test]
    fn the_environment_wins_over_the_flag() {
        let fast = "probe_interval_ms=1000,probe_timeout_ms=4000,ack_timeout_ms=4000";
        let policy = resolve(Some(fast), Some(CONSERVATIVE)).unwrap();
        assert_eq!(policy.probe_interval, Duration::from_secs(1));
        assert_eq!(
            resolve(Some(""), Some(CONSERVATIVE)),
            Ok(DirectPathPolicy::CONSERVATIVE)
        );
    }

    #[test]
    fn malformed_or_unsafe_policies_are_refused() {
        for spec in [
            "probe_interval_ms=2000,probe_timeout_ms=10000",
            "probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000,ack_timeout_ms=9",
            "probe_interval_ms=2000,probe_timeout_ms=10000,ack_ms=10000",
            "probe_interval_ms=2s,probe_timeout_ms=10000,ack_timeout_ms=10000",
            "2000,10000,10000",
            "probe_interval_ms=10000,probe_timeout_ms=10000,ack_timeout_ms=10000",
            "probe_interval_ms=0,probe_timeout_ms=10000,ack_timeout_ms=10000",
        ] {
            assert!(
                resolve(None, Some(spec))
                    .unwrap_err()
                    .starts_with("invalid --direct-path"),
                "{spec}"
            );
        }
    }
}
