//! Stopping the agent without leaving its TURN allocations held on the relay.
//!
//! An allocation is released by a message to the relay (Refresh with LIFETIME 0) that its owner
//! sends as the route ends. A process that simply exits sends none, and the relay keeps the
//! allocation, counted against everyone's share, until it expires. So a stop (SIGTERM, ctrl-c,
//! or the updater handing over to the next version) shuts the node down, which ends its
//! sessions and their routes, and gives the releases [`TURN_RELEASE_TIMEOUT`] to go out. Never
//! longer: a relay that cannot be reached must not hold up a stop or an update, so the process
//! exits once that deadline has passed whatever is still running.

use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{all_turn_allocations_released, TURN_RELEASE_TIMEOUT};
use std::future::Future;
use std::time::Duration;
use tokio::sync::Notify;

/// Asked by the updater once its successor has the swap.
static STOP: Notify = Notify::const_new();

/// How long after a stop is asked for the process exits regardless: the releases' deadline
/// and a little for the node to end its sessions first.
const EXIT_DEADLINE: Duration = TURN_RELEASE_TIMEOUT.saturating_add(Duration::from_millis(500));

/// Runs `node` to its end (a stop shuts it down: `CitadelWorkspaceService::with_stop_on_signal`),
/// then waits for its TURN allocations' releases, up to [`TURN_RELEASE_TIMEOUT`].
pub async fn run_and_release<E>(node: impl Future<Output = Result<(), E>>) -> Result<(), E> {
    let ended = node.await;
    if !all_turn_allocations_released(TURN_RELEASE_TIMEOUT).await {
        warn!(target: "citadel", "Some TURN allocations were not released within {TURN_RELEASE_TIMEOUT:?}; the relay keeps them until they expire");
    }
    ended
}

/// The updater's hand-over: asks the node to stop, and exits regardless once the deadline has
/// passed (a service that does not watch for stops still exits).
pub fn stop_for_update() {
    STOP.notify_one();
    exit_after_deadline();
}

/// Resolves when the process is asked to stop, with what asked; never when `enabled` is false.
/// From then the process has [`EXIT_DEADLINE`] left.
pub(crate) async fn requested(enabled: bool) -> &'static str {
    if !enabled {
        return std::future::pending().await;
    }
    let why = signalled().await;
    info!(target: "citadel", "Stopping ({why}): ending sessions and releasing their TURN allocations");
    exit_after_deadline();
    why
}

fn exit_after_deadline() {
    let _ = std::thread::spawn(|| {
        std::thread::sleep(EXIT_DEADLINE);
        std::process::exit(0);
    });
}

async fn signalled() -> &'static str {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        match signal(SignalKind::terminate()) {
            Ok(mut terminate) => tokio::select! {
                _ = terminate.recv() => "SIGTERM",
                _ = tokio::signal::ctrl_c() => "ctrl-c",
                _ = STOP.notified() => "update",
            },
            Err(err) => {
                warn!(target: "citadel", "SIGTERM cannot be watched ({err}); stopping on ctrl-c or an update only");
                tokio::select! {
                    _ = tokio::signal::ctrl_c() => "ctrl-c",
                    _ = STOP.notified() => "update",
                }
            }
        }
    }
    #[cfg(not(unix))]
    tokio::select! {
        _ = tokio::signal::ctrl_c() => "ctrl-c",
        _ = STOP.notified() => "update",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    /// A node that ends returns its own result, and with no allocation left to release the
    /// run does not wait for the release deadline.
    #[tokio::test]
    async fn a_node_that_ends_returns_its_result_without_waiting_for_nothing() {
        let started = Instant::now();
        assert_eq!(
            run_and_release(async { Err::<(), _>("node failed") }).await,
            Err("node failed")
        );
        assert!(
            started.elapsed() < TURN_RELEASE_TIMEOUT,
            "{:?}",
            started.elapsed()
        );
    }

    /// A service that does not watch for stops is never told to stop.
    #[tokio::test]
    async fn an_unwatched_service_is_never_asked_to_stop() {
        let asked = tokio::time::timeout(Duration::from_millis(50), requested(false)).await;
        assert!(asked.is_err());
    }
}
