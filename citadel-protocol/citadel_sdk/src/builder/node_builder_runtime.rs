//! The runtime a node built here can run on: a multi-threaded Tokio runtime with
//! [`DEFAULT_WORKER_THREADS`](crate::runtime::DEFAULT_WORKER_THREADS) workers, or the count named
//! with [`NodeBuilder::with_worker_threads`] (crate::runtime says why four).

use super::NodeBuilder;
use crate::prelude::{PlatformOps, Ratchet};
use crate::runtime::WorkerThreads;
use citadel_io::tokio::runtime::Runtime;

impl<R: Ratchet, T: PlatformOps> NodeBuilder<R, T> {
    /// The worker threads [`NodeBuilder::runtime`] gives its runtime; zero is taken as one.
    pub fn with_worker_threads(&mut self, workers: usize) -> &mut Self {
        self.worker_threads = WorkerThreads::new(workers);
        self
    }

    /// The worker threads [`NodeBuilder::runtime`] gives its runtime.
    pub fn worker_threads(&self) -> WorkerThreads {
        self.worker_threads
    }

    /// A multi-threaded runtime to run this node on, e.g.
    /// `builder.runtime()?.block_on(builder.build(kernel)?)`.
    pub fn runtime(&self) -> std::io::Result<Runtime> {
        self.worker_threads.runtime()
    }
}

#[cfg(test)]
mod tests {
    use crate::builder::node_builder::DefaultNodeBuilder;
    use crate::runtime::DEFAULT_WORKER_THREADS;

    #[test]
    fn a_builder_runs_four_workers_unless_told_otherwise() {
        let builder = DefaultNodeBuilder::default();
        assert_eq!(builder.worker_threads().get(), DEFAULT_WORKER_THREADS);
        let rt = builder.runtime().expect("a runtime");
        assert_eq!(rt.metrics().num_workers(), DEFAULT_WORKER_THREADS);
    }

    #[test]
    fn a_builder_honours_the_count_it_is_given() {
        let mut builder = DefaultNodeBuilder::default();
        let _ = builder.with_worker_threads(2);
        assert_eq!(builder.worker_threads().get(), 2);
        assert_eq!(
            builder
                .runtime()
                .expect("a runtime")
                .metrics()
                .num_workers(),
            2
        );
    }

    #[test]
    fn a_builder_told_zero_runs_one() {
        let mut builder = DefaultNodeBuilder::default();
        let _ = builder.with_worker_threads(0);
        assert_eq!(
            builder
                .runtime()
                .expect("a runtime")
                .metrics()
                .num_workers(),
            1
        );
    }
}
