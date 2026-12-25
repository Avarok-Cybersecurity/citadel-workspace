//! The unattended exit's clients, in the SDK's one registry of an exit's clients
//! ([`ExitClients`]): each admitted with whether it is in the audience now; one the audience no
//! longer holds is ended with its reason, and one it holds again joins again from the same ends.

use citadel_sdk::vpn::citadel_vpn::CloseReason;
use citadel_sdk::vpn::{Admitted, ClientStream, ExitClients, Lease, SharedSink};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

use crate::kernel::vpn::tunnel::agent_ports::TapEnds;
use crate::kernel::vpn::tunnel::ports::CitadelEnds;

pub(super) type Source = <TapEnds as CitadelEnds>::Source;
pub(super) type Sink = <TapEnds as CitadelEnds>::Sink;
pub(super) type Client = ClientStream<Lease<Source>, SharedSink<Sink>>;
type Admission = Admitted<Source, Sink, ()>;

/// The exit's clients, and where a client joined again goes to the running exit.
#[derive(Clone)]
pub(super) struct Served {
    clients: ExitClients<Source, Sink, ()>,
    /// Each peer's admission, held until it leaves or is admitted again.
    admitted: Arc<parking_lot::Mutex<HashMap<u64, Admission>>>,
    rejoins: UnboundedSender<Client>,
}

impl Served {
    /// The clients, and the receiver of the joins again the running exit takes.
    pub(super) fn new() -> (Self, UnboundedReceiver<Client>) {
        let (rejoins, rejoined) = unbounded_channel();
        let served = Self {
            clients: ExitClients::default(),
            admitted: Arc::default(),
            rejoins,
        };
        (served, rejoined)
    }

    pub(super) fn admit(&self, peer: u64, in_audience: bool, source: Source, sink: Sink) -> Client {
        let (client, admitted) = self.clients.admit(peer, (), in_audience, source, sink);
        let _ = self.admitted.lock().insert(peer, admitted);
        client
    }

    /// `peer`'s channel ended: it is forgotten.
    pub(super) fn left(&self, peer: u64) {
        let _ = self.admitted.lock().remove(&peer);
    }

    /// The peers served now.
    pub(super) fn audience(&self) -> Vec<u64> {
        self.clients
            .audience()
            .into_iter()
            .map(|(cid, ())| cid)
            .collect()
    }

    /// The peers known but not served.
    pub(super) fn outside(&self) -> Vec<u64> {
        self.clients
            .outside()
            .into_iter()
            .map(|(cid, ())| cid)
            .collect()
    }

    /// Ends `peer`'s stream, telling it `reason`.
    pub(super) async fn end(&self, peer: u64, reason: CloseReason) {
        if self.clients.end(peer, reason).await {
            log::info!(target: "citadel", "[VPN] unattended: {peer}'s stream ended: {reason:?}");
        }
    }

    /// Joins `peer` again, in the audience.
    pub(super) fn readmit(&self, peer: u64) {
        if let Some(client) = self.clients.readmit(peer) {
            let _ = self.rejoins.send(client);
        }
    }
}
