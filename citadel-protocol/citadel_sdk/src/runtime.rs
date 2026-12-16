//! The multi-threaded Tokio runtime a native node runs on, with its worker count named in one
//! place.
//!
//! A node runs on whatever runtime its future is awaited in ([`NodeBuilder::build`] builds no
//! runtime of its own). A program that builds one with [`WorkerThreads::runtime`] (or
//! [`NodeBuilder::runtime`]) gets [`DEFAULT_WORKER_THREADS`] workers unless it names another
//! count. `#[tokio::main]` still works and keeps Tokio's own default: one worker per core.
//!
//! Only the multi-threaded build on a native target has this: the single-threaded build runs a
//! node inside a `LocalSet`, and the browser has no Tokio runtime to configure.
//!
//! [`NodeBuilder::build`]: crate::prelude::NodeBuilder::build
//! [`NodeBuilder::runtime`]: crate::prelude::NodeBuilder::runtime

use citadel_io::tokio::runtime::{Builder, Runtime};
use std::num::NonZeroUsize;

/// The worker threads a node's runtime gets when the program names no other count.
///
/// Four, not Tokio's one per core. Measured on the SDK's `e2e_c2s` message-cost bench (echoed
/// AES-GCM-256 messages over one C2S session, 2026-12): four workers beat sixteen (Tokio's default
/// on the 16-core machine measured) by 5-19 % for messages of 1150 bytes and more. Sixteen won
/// only for 64-byte messages, by 7 %. A session's work does not spread usefully over more threads
/// than that; the extra workers mostly steal tasks from each other.
///
/// Servers (the workspace server kernel, the example server) intentionally keep Tokio's
/// one-per-core default: this bench measured one session, and a server's many-session load is
/// not yet benchmarked.
pub const DEFAULT_WORKER_THREADS: usize = 4;

/// How many worker threads a node's multi-threaded runtime runs. Never zero: a request for none
/// is taken as one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WorkerThreads(NonZeroUsize);

impl WorkerThreads {
    /// [`DEFAULT_WORKER_THREADS`].
    pub const DEFAULT: Self = match NonZeroUsize::new(DEFAULT_WORKER_THREADS) {
        Some(count) => Self(count),
        None => panic!("DEFAULT_WORKER_THREADS is at least one"),
    };

    /// `requested` workers, or one when `requested` is zero.
    pub fn new(requested: usize) -> Self {
        Self(NonZeroUsize::new(requested).unwrap_or(NonZeroUsize::MIN))
    }

    /// The count.
    pub fn get(self) -> usize {
        self.0.get()
    }

    /// A multi-threaded runtime with this many workers and every driver (I/O, time) enabled:
    /// what `#[tokio::main]` builds, with the worker count set.
    pub fn runtime(self) -> std::io::Result<Runtime> {
        Builder::new_multi_thread()
            .worker_threads(self.get())
            .enable_all()
            .build()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_default_is_four_workers() {
        assert_eq!(DEFAULT_WORKER_THREADS, 4);
        assert_eq!(WorkerThreads::DEFAULT.get(), 4);
        let rt = WorkerThreads::DEFAULT.runtime().expect("a runtime");
        assert_eq!(rt.metrics().num_workers(), 4);
    }

    #[test]
    fn a_named_count_is_the_count_the_runtime_runs() {
        let rt = WorkerThreads::new(7).runtime().expect("a runtime");
        assert_eq!(rt.metrics().num_workers(), 7);
    }

    #[test]
    fn zero_workers_is_taken_as_one() {
        assert_eq!(WorkerThreads::new(0).get(), 1);
        let rt = WorkerThreads::new(0).runtime().expect("a runtime");
        assert_eq!(rt.metrics().num_workers(), 1);
    }
}
