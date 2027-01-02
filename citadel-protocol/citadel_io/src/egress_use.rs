//! What one of the program's own connections is for. Whoever dials or gathers says so around the
//! work ([`for_use`]), and every socket made and every name looked up within it carries it to the
//! program's own way out (`egress`), which decides by it where the connection goes. A task
//! started within that work keeps it ([`carried`]).
//!
//! A browser makes no sockets of its own, so there it is said to nobody.

use std::future::Future;

/// What a connection is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Use {
    /// The link of account `cid` to its own server.
    Server { cid: u64 },
    /// The link of account `session_cid` to `peer_cid`, by whatever it runs over: the two
    /// themselves, a relay, or somewhere they meet.
    Peer { session_cid: u64, peer_cid: u64 },
}

#[cfg(not(target_family = "wasm"))]
mod said {
    use super::*;

    crate::tokio::task_local! {
        static USE: Option<Use>;
    }

    /// What the work under way is for; `None` when nobody said.
    pub fn current() -> Option<Use> {
        USE.try_with(|what| *what).ok().flatten()
    }

    /// `work`, which is for `what`.
    pub fn for_use<F: Future>(
        what: impl Into<Option<Use>>,
        work: F,
    ) -> impl Future<Output = F::Output> {
        USE.scope(what.into(), work)
    }

    /// `work`, to be run as a task of its own, for what the work that starts it is for.
    pub fn carried<F: Future>(work: F) -> impl Future<Output = F::Output> {
        USE.scope(current(), work)
    }

    /// `make`, which is for `what` and does not wait.
    pub fn made_for<T>(what: Option<Use>, make: impl FnOnce() -> T) -> T {
        USE.sync_scope(what, make)
    }
}

#[cfg(target_family = "wasm")]
mod said {
    use super::*;

    /// `work`, which is for `what`.
    pub fn for_use<F: Future>(
        _what: impl Into<Option<Use>>,
        work: F,
    ) -> impl Future<Output = F::Output> {
        work
    }

    /// `work`, to be run as a task of its own.
    pub fn carried<F: Future>(work: F) -> impl Future<Output = F::Output> {
        work
    }
}

pub use said::*;

#[cfg(all(test, not(target_family = "wasm")))]
mod tests {
    use super::*;
    use crate::tokio;

    const SERVER: Use = Use::Server { cid: 1 };
    const PEER: Use = Use::Peer {
        session_cid: 1,
        peer_cid: 2,
    };

    #[tokio::test]
    async fn work_is_for_what_was_said_around_it_and_for_nothing_after_it() {
        assert_eq!(current(), None);
        let within = for_use(SERVER, async {
            let inner = for_use(PEER, async { current() }).await;
            (current(), inner)
        });
        assert_eq!(within.await, (Some(SERVER), Some(PEER)));
        assert_eq!(current(), None);
        assert_eq!(made_for(Some(PEER), current), Some(PEER));
    }

    #[tokio::test]
    async fn a_task_keeps_what_the_work_that_started_it_is_for() {
        let started = for_use(PEER, async {
            let alone = tokio::spawn(async { current() });
            (tokio::spawn(carried(async { current() })), alone)
        });
        let (keeps, alone) = started.await;
        assert_eq!(keeps.await.unwrap(), Some(PEER));
        assert_eq!(alone.await.unwrap(), None, "the control");
        assert_eq!(
            tokio::spawn(carried(async { current() })).await.unwrap(),
            None
        );
    }
}
