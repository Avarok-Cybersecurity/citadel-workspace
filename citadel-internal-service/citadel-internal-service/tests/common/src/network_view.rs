//! A window's network view as the agent keeps it current: its answer to `GetNetworkTopology`,
//! then every `NetworkTopologyNotification` and `PathSelectionNotification` it pushes. Nothing
//! here asks again, so a view the agent stops updating fails instead of being read afresh.

use citadel_internal_service_types::{
    InternalServiceResponse, LinkWeight, LiveNetworkTopology, PathCategory, PathSelection,
    TrafficClassReport,
};
use std::time::Duration;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

/// How long the agent may take to push a change: it looks a second after a change wakes it, and
/// every two seconds regardless (`kernel/topology/emit.rs`). The rest is room for a loaded runner.
pub const PUSH_BOUND: Duration = Duration::from_secs(10);

/// The path the graph shows `peer` on, if it shows the peer.
pub fn peer_path(topology: &LiveNetworkTopology<LinkWeight>, peer: u64) -> Option<PathCategory> {
    topology
        .nodes
        .iter()
        .find(|n| n.metadata.cid == Some(peer))
        .and_then(|n| n.metadata.peer_path.as_ref())
        .map(|p| p.current)
}

/// Reads the view until `peer` is on `want` both in the graph and in `class`'s selection, and
/// returns that graph and selection. Panics after `bound` with what the view last showed.
pub async fn view_settles(
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    peer: u64,
    class: TrafficClassReport,
    want: PathCategory,
    bound: Duration,
) -> (LiveNetworkTopology<LinkWeight>, PathSelection) {
    let deadline = tokio::time::Instant::now() + bound;
    let mut graph: Option<LiveNetworkTopology<LinkWeight>> = None;
    let mut selection: Option<PathSelection> = None;
    let ours = |s: &PathSelection| s.peer_cid == peer && s.traffic_class == class;
    loop {
        if let (Some(g), Some(s)) = (&graph, &selection) {
            if peer_path(g, peer) == Some(want) && s.category == want {
                return (g.clone(), s.clone());
            }
        }
        let shown = (
            graph.as_ref().map(|g| peer_path(g, peer)),
            selection.as_ref().map(|s| s.category),
        );
        let got = tokio::time::timeout_at(deadline, rx.recv())
            .await
            .unwrap_or_else(|_| {
                panic!("the view did not show the peer on {want:?} within {bound:?}; (graph, selection) last showed {shown:?}")
            })
            .expect("service channel closed");
        match got {
            InternalServiceResponse::GetNetworkTopologySuccess(s) => {
                selection = s.selections.iter().find(|x| ours(x)).cloned().or(selection);
                graph = Some(s.topology);
            }
            InternalServiceResponse::NetworkTopologyNotification(n) => graph = Some(n.topology),
            InternalServiceResponse::PathSelectionNotification(n) if ours(&n.selection) => {
                selection = Some(n.selection)
            }
            _ => {}
        }
    }
}

/// Splits `rx` in two: session `cid`'s view (its answer and what the agent pushes for it) goes to
/// the second, everything else to the first, for a helper that refuses what it does not expect.
pub fn split_view(
    mut rx: UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
) -> (
    UnboundedReceiver<InternalServiceResponse>,
    UnboundedReceiver<InternalServiceResponse>,
) {
    let (rest_tx, rest) = unbounded_channel();
    let (view_tx, view) = unbounded_channel();
    tokio::spawn(async move {
        while let Some(r) = rx.recv().await {
            let view_of = match &r {
                InternalServiceResponse::GetNetworkTopologySuccess(s) => Some(s.cid),
                InternalServiceResponse::NetworkTopologyNotification(n) => Some(n.cid),
                InternalServiceResponse::PathSelectionNotification(n) => Some(n.cid),
                _ => None,
            };
            let to = if view_of == Some(cid) {
                &view_tx
            } else {
                &rest_tx
            };
            if to.send(r).is_err() && rest_tx.is_closed() && view_tx.is_closed() {
                return;
            }
        }
    });
    (rest, view)
}
