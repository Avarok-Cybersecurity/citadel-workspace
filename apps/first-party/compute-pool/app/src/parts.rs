//! The app's fixed parts: its toolbar and what each button means, and what an outcome tells the
//! pool or the log.

use citadel_app_sdk::ihttp::{Outcome, Via};
use citadel_app_sdk::log;
use citadel_app_sdk::types::calls::ToolbarItem;
use citadel_app_sdk::types::{decode, Refused};
use compute_pool_core::jobs::Job;
use compute_pool_core::pool::Mode;
use compute_pool_core::wire::ChunkResults;

pub(crate) fn toolbar() -> Vec<ToolbarItem> {
    let item = |id: &str, label: &str| ToolbarItem {
        id: id.into(),
        label: label.into(),
        icon_name: None,
    };
    vec![
        item("run-primes", "Run: count primes"),
        item("run-sha", "Run: SHA-256 chains"),
        item("mode-prefer", "P2P, then relay"),
        item("mode-p2p", "P2P only"),
        item("mode-relay", "Relay only"),
    ]
}

/// What one worker's outcome tells the pool.
pub(crate) fn answer_of(outcome: &Outcome, planned: Via) -> (Result<ChunkResults, String>, Via) {
    match outcome {
        Outcome::Ok(r) if r.head.status == 200 => (
            decode::<ChunkResults>(&r.body).map_err(|_| "unreadable answer".into()),
            r.via,
        ),
        Outcome::Ok(r) => (Err(format!("status {}", r.head.status)), r.via),
        Outcome::Failed(refused) => (Err(format!("{refused:?}")), planned),
        Outcome::Skipped => (Err("skipped".into()), planned),
    }
}

pub(crate) fn job_of(button: &str, now_ms: u64) -> Option<Job> {
    match button {
        "run-primes" => Some(Job::Primes {
            lo: 0,
            hi: 2_000_000,
        }),
        "run-sha" => Some(Job::ShaChain {
            seed: now_ms,
            n: 20_000,
        }),
        _ => None,
    }
}

pub(crate) fn mode_of(button: &str) -> Option<Mode> {
    match button {
        "mode-prefer" => Some(Mode::Prefer),
        "mode-p2p" => Some(Mode::P2p),
        "mode-relay" => Some(Mode::Relay),
        _ => None,
    }
}

/// A refused report loses nothing but what the Task Manager shows.
pub(crate) fn heard<A>(_: &mut A, said: Result<(), Refused>) {
    if let Err(e) = said {
        let _ = log::warn(&format!("work: {e:?}"));
    }
}
