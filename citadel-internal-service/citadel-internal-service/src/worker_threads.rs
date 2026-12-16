//! How many worker threads the installed agent's runtime runs: the SDK's
//! [`DEFAULT_WORKER_THREADS`] (four, and `citadel_sdk::runtime` says why), unless
//! [`WORKER_THREADS_ENV`] names another count.
//!
//! An environment variable, not a flag: the binaries parse their flags inside the runtime, and
//! this must be known before the runtime exists. Read once at start, by both agent binaries.

pub use citadel_sdk::runtime::{WorkerThreads, DEFAULT_WORKER_THREADS};

/// The environment variable that overrides [`DEFAULT_WORKER_THREADS`].
pub const WORKER_THREADS_ENV: &str = "INTERNAL_SERVICE_WORKER_THREADS";

/// The count from the variable's value: unset or empty is [`WorkerThreads::DEFAULT`]; a whole
/// number is that many workers, zero taken as one; anything else stops startup with the reason.
pub fn resolve(env_value: Option<&str>) -> Result<WorkerThreads, String> {
    match env_value.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(WorkerThreads::DEFAULT),
        Some(value) => value.parse::<usize>().map(WorkerThreads::new).map_err(|_| {
            format!(
                "{WORKER_THREADS_ENV}={value:?} is not a whole number of worker threads; unset \
                 it for the default ({DEFAULT_WORKER_THREADS})."
            )
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unset_or_empty_is_the_sdk_default() {
        assert_eq!(resolve(None), Ok(WorkerThreads::DEFAULT));
        assert_eq!(resolve(Some("")), Ok(WorkerThreads::DEFAULT));
        assert_eq!(resolve(Some("  ")), Ok(WorkerThreads::DEFAULT));
        assert_eq!(WorkerThreads::DEFAULT.get(), 4);
    }

    #[test]
    fn a_number_is_that_many_workers() {
        assert_eq!(resolve(Some("16")).map(WorkerThreads::get), Ok(16));
        assert_eq!(resolve(Some(" 2 ")).map(WorkerThreads::get), Ok(2));
    }

    #[test]
    fn zero_is_one_worker() {
        assert_eq!(resolve(Some("0")).map(WorkerThreads::get), Ok(1));
    }

    #[test]
    fn anything_else_stops_startup_naming_the_variable() {
        for bad in ["four", "-1", "2.5", "4 threads"] {
            let why = resolve(Some(bad)).expect_err(bad);
            assert!(why.contains(WORKER_THREADS_ENV), "{why}");
            assert!(why.contains(bad), "{why}");
        }
    }
}
