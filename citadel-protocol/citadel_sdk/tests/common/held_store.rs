//! A server whose store waits: a real [`SqlHost`] that holds chosen statements until the test
//! releases them, so a packet's handler stands at a known await while its stream ends.
#![allow(dead_code)] // each suite uses its own subset

use super::group::{Events, GroupTestKernel};
use super::link_kill::KillableProxy;
use crate::sqlite_host::SqliteHost;
use citadel_io::tokio;
use citadel_io::tokio::sync::watch;
use citadel_sdk::async_trait;
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::{link_mode, managed, server_test_node, ManualClock};
use std::future::Future;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Bounds each wait on a loaded runner; what is waited for never comes on a build without it.
pub const PATIENCE: Duration = Duration::from_secs(30);

/// Reads every account a server lists (`PeerSignal::GetRegisteredPeers`).
pub const LISTS_ACCOUNTS: &str = "SELECT cid FROM citadel_cnacs WHERE is_personal = 0";
/// Settles a pair's standing request, the first step of an acceptance.
pub const SETTLES_A_REQUEST: &str = "DELETE FROM citadel_bytemap WHERE cid = ? AND peer_cid = ?";

/// The test's hand on a [`HeldStore`].
#[derive(Clone)]
pub struct StoreHold {
    held: Arc<Mutex<Option<&'static str>>>,
    waiting: Arc<watch::Sender<usize>>,
    abandoned: Arc<watch::Sender<usize>>,
    released: Arc<watch::Sender<Option<Result<(), String>>>>,
}

impl StoreHold {
    fn new() -> Self {
        Self {
            held: Arc::default(),
            waiting: Arc::new(watch::channel(0).0),
            abandoned: Arc::new(watch::channel(0).0),
            released: Arc::new(watch::channel(None).0),
        }
    }

    /// Holds every statement that starts with `sql` from now on.
    pub fn hold(&self, sql: &'static str) {
        *self.held.lock().unwrap() = Some(sql);
    }

    /// Lets the held statements, and any later one, run.
    pub fn release(&self) {
        let _ = self.released.send_replace(Some(Ok(())));
    }

    /// Fails the held statements, and any later one, with `reason`.
    pub fn fail(&self, reason: &str) {
        let _ = self.released.send_replace(Some(Err(reason.to_string())));
    }

    /// Waits until `n` statements in all have been held.
    pub async fn holding(&self, n: usize) {
        reaches(&self.waiting, n, "statements were held").await;
    }

    /// How many statements in all have been held.
    pub fn held_so_far(&self) -> usize {
        *self.waiting.borrow()
    }

    /// Waits until the callers of `n` held statements have gone without an answer.
    pub async fn abandoned(&self, n: usize) {
        reaches(&self.abandoned, n, "held callers ended").await;
    }

    async fn pass(&self, statements: &[SqlStatement]) -> Result<(), String> {
        let held = *self.held.lock().unwrap();
        let holds = |sql: &str| held.is_some_and(|held| sql.starts_with(held));
        if !statements.iter().any(|statement| holds(statement.sql)) {
            return Ok(());
        }
        let mut released = self.released.subscribe();
        self.waiting.send_modify(|n| *n += 1);
        let mut caller = Caller(Some(self.abandoned.clone()));
        let outcome = released.wait_for(Option::is_some).await;
        let outcome = outcome.expect("the hold outlives its store").clone();
        caller.0 = None;
        outcome.expect("just waited for")
    }
}

async fn reaches(count: &watch::Sender<usize>, n: usize, what: &str) {
    let mut count = count.subscribe();
    let reached = tokio::time::timeout(PATIENCE, count.wait_for(|count| *count >= n)).await;
    assert!(reached.is_ok(), "never: {n} {what}");
}

/// Counts a held statement's caller that is dropped before its answer.
struct Caller(Option<Arc<watch::Sender<usize>>>);

impl Drop for Caller {
    fn drop(&mut self) {
        if let Some(abandoned) = &self.0 {
            abandoned.send_modify(|n| *n += 1);
        }
    }
}

struct HeldStore {
    inner: SqliteHost,
    hold: StoreHold,
}

#[async_trait]
impl SqlHost for HeldStore {
    async fn execute(&self, statements: Vec<SqlStatement>) -> Result<Vec<Vec<SqlRow>>, String> {
        self.hold.pass(&statements).await?;
        self.inner.execute(statements).await
    }

    fn storage_quota(&self) -> Result<StorageQuota, String> {
        self.inner.storage_quota()
    }
}

/// A managed server on a clock the test moves, its accounts in a store the test can hold.
pub fn held_server() -> (
    NodeFuture<'static, impl NetKernel<StackedRatchet>>,
    SocketAddr,
    StoreHold,
    Arc<ManualClock>,
) {
    citadel_logging::setup_log();
    let (hold, clock) = (StoreHold::new(), ManualClock::new());
    let store = HostSqlHandle::new(HeldStore {
        inner: SqliteHost::in_memory(StorageQuota::Unlimited),
        hold: hold.clone(),
    });
    let links = managed(clock.clone());
    let (server, addr) = server_test_node(EmptyKernel::<StackedRatchet>::default(), |builder| {
        let _ = builder
            .with_link_manager(links)
            .with_backend(BackendType::HostSql(store));
    });
    (server, addr, hold, clock)
}

/// A client node that heals its own path, as a shipped one does.
pub fn managed_client<F, Fut>(body: F) -> NodeFuture<'static, impl NetKernel<StackedRatchet>>
where
    F: FnOnce(NodeRemote<StackedRatchet>, Events) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<(), NetworkError>> + Send + 'static,
{
    citadel_sdk::test_common::node_builder()
        .with_link_manager(link_mode())
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .build(GroupTestKernel::new(body))
        .unwrap()
}

/// How the heal of a client's next lost stream ended, whatever attempts it retried before.
pub async fn heal_ended(events: &mut Events) -> HealStep {
    let ended = async {
        loop {
            match events.recv().await.expect("the event stream ended") {
                NodeResult::LinkHeal(heal) => match heal.step {
                    HealStep::Failed {
                        next_retry_in: Some(_),
                        ..
                    } => continue,
                    end => return end,
                },
                _ => continue,
            }
        }
    };
    tokio::time::timeout(PATIENCE * 2, ended)
        .await
        .expect("the heal never ended")
}

pub async fn heals(events: &mut Events) {
    assert_eq!(heal_ended(events).await, HealStep::Reattached);
}

/// Returns once the server has read all that `cid`'s session sent before: it answers a probe.
pub async fn read_so_far(remote: &NodeRemote<StackedRatchet>, cid: u64) {
    let probe = remote.probe_server(cid, PATIENCE).await;
    assert!(matches!(probe, ServerProbeOutcome::Ok(_)), "{probe:?}");
}

/// Each way a server's stream of a session ends while the session goes on.
#[derive(Clone, Copy, Debug)]
pub enum StreamEnd {
    /// Closed, and no other stream within the time handlers are given to finish on it.
    Closed,
    Reset,
    /// Still open when the client's next stream takes the session over.
    Displaced,
}

impl StreamEnd {
    /// Ends the live stream, and returns once the client may open the next.
    pub async fn end(self, proxy: &KillableProxy) {
        match self {
            StreamEnd::Closed => {
                proxy.refuse(true);
                proxy.cut();
                // Past the two seconds a closed stream's handlers get (`STREAM_END_GRACE`).
                tokio::time::sleep(Duration::from_secs(3)).await;
                proxy.refuse(false);
            }
            StreamEnd::Reset => proxy.reset(),
            StreamEnd::Displaced => proxy.vanish(),
        }
    }
}
