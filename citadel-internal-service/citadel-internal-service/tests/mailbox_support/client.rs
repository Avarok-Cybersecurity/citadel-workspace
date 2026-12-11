//! Test clients: each with its own account store, dialling the server directly or through a
//! WebTransport route (R6).
//!
//! Each client node runs on a runtime of its own. A node's future can resolve while protocol
//! tasks it spawned run on (the SDK detaches its server task at shutdown), still saving the
//! account into its directory; only ending the runtime ends them all. So a run removes its
//! account directories once every client of it has been killed, never while one might write.

use citadel_sdk::prelude::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// Test value: every test account's password.
pub const PASSWORD: &str = "password-1234";

/// One test's client accounts, each in a directory of its own, and the count of its clients
/// still running. Ending the run removes the directories, and refuses while a client runs.
pub struct Run {
    id: String,
    users: Mutex<Vec<String>>,
    live: Arc<AtomicUsize>,
}

impl Run {
    pub fn new() -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            users: Mutex::default(),
            live: Arc::default(),
        }
    }

    /// `user`'s account store: the same directory for every client of `user` in this run, so a
    /// later login finds what the registration stored.
    pub fn backend(&self, user: &str) -> BackendType {
        let mut users = self.users.lock().unwrap();
        if !users.iter().any(|known| known == user) {
            users.push(user.to_string());
        }
        BackendType::Filesystem(self.dir(user).to_string_lossy().into_owned())
    }

    fn dir(&self, user: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("citadel-r3-{}-{user}", self.id))
    }

    /// Runs a client node for `user`, its account in this run's directory for `user`.
    pub fn client<K: NetKernel<StackedRatchet> + 'static>(
        &self,
        kernel: K,
        user: &str,
        routes: Option<WebTransportRoutes>,
    ) -> ClientNode {
        let mut node = run_client(kernel, self.backend(user), routes);
        self.live.fetch_add(1, Ordering::SeqCst);
        node.counted = Some(self.live.clone());
        node
    }

    /// Removes every account directory of this run. Every client of it must have been killed
    /// first: one still running may be saving its account into the directory being removed.
    pub async fn end(self) {
        let live = self.live.load(Ordering::SeqCst);
        assert_eq!(
            live, 0,
            "{live} client(s) of this run still running: kill them first"
        );
        for user in self.users.lock().unwrap().iter() {
            std::fs::remove_dir_all(self.dir(user)).expect("remove the client's account directory");
        }
    }
}

/// A client node on a runtime of its own, until [`ClientNode::kill`] ends that runtime.
pub struct ClientNode {
    runtime: Option<tokio::runtime::Runtime>,
    counted: Option<Arc<AtomicUsize>>,
}

impl ClientNode {
    /// Stops the client as a killed process stops: no sign-out, and every task it spawned gone.
    /// Returns once none of them can run again, any file write in flight finished.
    pub async fn kill(mut self) {
        let runtime = self.runtime.take().expect("a client is killed once");
        tokio::task::spawn_blocking(move || drop(runtime))
            .await
            .expect("the client's runtime ended");
        if let Some(live) = self.counted.take() {
            live.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

impl Drop for ClientNode {
    /// A client never killed still stops when its test ends, without waiting: it stays counted
    /// as running, so its run refuses to remove the directory it may still write to.
    fn drop(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

/// Runs a client node with its account store in `backend`, until it is killed or dropped.
/// `routes` name where servers also answer WebTransport; `None` dials their WebSocket or TCP
/// address alone.
pub fn run_client<K: NetKernel<StackedRatchet> + 'static>(
    kernel: K,
    backend: BackendType,
    routes: Option<WebTransportRoutes>,
) -> ClientNode {
    let mut builder = DefaultNodeBuilder::default();
    let _ = builder
        .with_link_manager(LinkManagerMode::Legacy)
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_node_type(NodeType::Peer)
        .with_backend(backend);
    if let Some(routes) = routes {
        // The test server's WebTransport certificate is self-signed, as its WebSocket's is.
        let _ = builder
            .with_insecure_skip_cert_verification()
            .with_webtransport_routes(routes);
    }
    // Test value: two workers carry one client's sessions.
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .expect("the client's runtime");
    let node = {
        let _inside = runtime.enter();
        builder.build(kernel).expect("client")
    };
    let _runs_until_killed = runtime.spawn(async move {
        if let Err(e) = node.await {
            citadel_sdk::logging::error!(target: "citadel", "client node ended: {e:?}");
        }
    });
    ClientNode {
        runtime: Some(runtime),
        counted: None,
    }
}
