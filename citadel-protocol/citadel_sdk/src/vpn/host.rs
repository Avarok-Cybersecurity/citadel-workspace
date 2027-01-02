//! [`ExitHost`]: an exit as any node runs it, a workspace server, an unattended node or a
//! person's computer (docs/plans/vpn/07-exit.md §7.12). It knows every connection its node
//! admitted, serves those the node lets it, and tells each what changes for it. The node brings
//! only its settings, whom it serves ([`Standing`]) and where the traffic leaves
//! ([`ExitEgress`](super::ExitEgress)); nothing here asks what kind of node it is.

use super::exec::ClientStream;
use super::link::Budget;
use super::open_tunnels::OpenTunnels;
use super::revocable::{Admitted, ExitClients, Lease, SharedSink};
use citadel_io::Mutex;
use citadel_vpn::{PacketSink, PacketSource, ServerOffer, Standing};
use futures::channel::mpsc::UnboundedSender;
use futures::channel::oneshot;
use std::sync::Arc;

#[cfg(not(target_family = "wasm"))]
mod start;

/// A client's VPN source, as a host holds it.
pub type ExitSource = Box<dyn PacketSource>;

/// A client's VPN sink: anything that sends frames and says its budget.
pub trait ExitSink: PacketSink + Budget {}
impl<T: PacketSink + Budget> ExitSink for T {}

/// One join of a client, as [`exec`](super::exec) takes it.
pub type ExitClient = ClientStream<Lease<ExitSource>, SharedSink<Box<dyn ExitSink>>>;

/// Held for as long as a client's connection lasts: dropping it forgets the client.
pub type ExitAdmitted<A> = Admitted<ExitSource, Box<dyn ExitSink>, A>;

/// The exit while it runs.
struct Running {
    offer: ServerOffer,
    /// Where a change of the workspace's setting goes, for an exit that follows it.
    follows_workspace: Option<UnboundedSender<bool>>,
    /// Where each join goes to it.
    joins: UnboundedSender<ExitClient>,
    open: OpenTunnels,
    /// Dropped, it ends.
    _stop: oneshot::Sender<()>,
}

struct Inner<A> {
    clients: ExitClients<ExitSource, Box<dyn ExitSink>, A>,
    runs: Mutex<Runs>,
}

struct Runs {
    /// With which start it is, so an old one's end takes no newer one down.
    #[cfg(not(target_family = "wasm"))]
    start: u64,
    now: Option<Running>,
    /// The workspace's setting for records, as the node was last told.
    workspace_records: bool,
}

/// A node's exit, shared by its clones. `A` is what the node knows a client's account as.
pub struct ExitHost<A>(Arc<Inner<A>>);

impl<A> Clone for ExitHost<A> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<A> Default for ExitHost<A> {
    fn default() -> Self {
        Self(Arc::new(Inner {
            clients: ExitClients::default(),
            runs: Mutex::new(Runs {
                #[cfg(not(target_family = "wasm"))]
                start: 0,
                now: None,
                // Until a node is told the setting, it records nobody by it (19 §19.5).
                workspace_records: false,
            }),
        }))
    }
}

impl<A: Clone + Send + 'static> ExitHost<A> {
    /// What the node offers now; `None` while its exit is off.
    pub fn offer(&self) -> Option<ServerOffer> {
        let runs = self.0.runs.lock();
        runs.now.as_ref().map(|running| running.offer.clone())
    }

    /// Whether the exit that runs now records as the workspace's setting says.
    pub fn follows_workspace(&self) -> bool {
        let runs = self.0.runs.lock();
        let now = runs.now.as_ref();
        now.is_some_and(|running| running.follows_workspace.is_some())
    }

    /// The workspace's setting for connection records, as the node is told it: an exit that
    /// follows it goes by it from now on, and from its next start. Whether what is offered changed.
    pub fn workspace_records(&self, on: bool) -> bool {
        let mut runs = self.0.runs.lock();
        runs.workspace_records = on;
        let Some(running) = &mut runs.now else {
            return false;
        };
        let Some(changed) = &running.follows_workspace else {
            return false;
        };
        if running.offer.records.on == on {
            return false;
        }
        running.offer.records.on = on;
        // It ended a moment ago: its next start goes by it.
        let _ = changed.unbounded_send(on);
        log::info!(target: "citadel", "vpn exit: the workspace's setting for connection records is now {}", if on { "on" } else { "off" });
        true
    }

    /// Whether `cid` has a tunnel through this exit now.
    pub fn serves(&self, cid: u64) -> bool {
        let runs = self.0.runs.lock();
        runs.now.as_ref().is_some_and(|run| run.open.has(cid))
    }

    /// Admits connection `cid` of `account` as it stands now: its asks are answered so until
    /// that changes. While the exit is off it is only known, and joined as the exit starts.
    pub fn admit(
        &self,
        cid: u64,
        account: A,
        standing: Standing,
        source: ExitSource,
        sink: Box<dyn ExitSink>,
    ) -> ExitAdmitted<A> {
        let clients = &self.0.clients;
        clients.admit(cid, account, standing, (source, sink), |c| self.join(c))
    }

    /// Every connection admitted, with its account and how it stands.
    pub fn known(&self) -> Vec<(u64, A, Standing)> {
        self.0.clients.known()
    }

    /// How each named connection stands from now on. One that was served and is refused has its
    /// stream ended at once and is told why; all of them are ended together, so none that is
    /// slow to take the news keeps another's stream open.
    pub async fn set(&self, standings: impl IntoIterator<Item = (u64, Standing)>) {
        let clients = &self.0.clients;
        let changes = standings
            .into_iter()
            .map(|(cid, standing)| clients.change(cid, standing, |c| self.join(c)));
        let _ = futures::future::join_all(changes).await;
    }

    /// Turns the exit off: every stream ends at once, and each client is told that it is no
    /// longer offered. The connections stay known.
    pub async fn stop(&self) {
        drop(self.0.runs.lock().now.take());
        self.0.clients.no_longer_offered().await;
    }

    fn join(&self, client: ExitClient) {
        if let Some(running) = &self.0.runs.lock().now {
            // It ended a moment ago: its end is on its way.
            let _ = running.joins.unbounded_send(client);
        }
    }
}

#[cfg(test)]
#[path = "host_tests.rs"]
mod tests;
#[cfg(test)]
#[path = "host_workspace_records_tests.rs"]
mod workspace_records_tests;
