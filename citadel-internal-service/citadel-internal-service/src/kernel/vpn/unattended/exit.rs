//! The unattended exit: each peer's VPN end, taken as its pair arrives, admitted ([`Served`])
//! with whether it is in the audience now, and served by the SDK's exit, with the clients joined
//! again. Where their traffic leaves is the binary's egress ([`super::egress`]).

use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::{Ended, Recording};
use futures::Stream;
use std::time::Duration;
use tokio::sync::mpsc::UnboundedReceiver;

use super::egress::ReadyExit;
use super::served::{Client, Served};

use crate::kernel::vpn::tap_udp::VpnTaps;
use crate::kernel::vpn::tunnel::agent_ports::TapEnds;
use crate::kernel::vpn::tunnel::ports::CitadelEnds;

/// How often the exit looks for a finished day to write its members' lines.
const RECORDS_CHECK: Duration = Duration::from_secs(60);

/// Serves the session's peers through `ready`, to `audience`, until the egress ends. Whether a
/// peer is in it is `serves`, asked as its pair arrives.
pub(super) async fn serve(
    audience: Audience,
    taps: VpnTaps,
    (served, rejoined): (Served, UnboundedReceiver<Client>),
    serves: impl Fn(u64) -> bool + Send + 'static,
    ready: ReadyExit,
) -> std::io::Result<Ended> {
    let arrivals = taps.lock().arrivals();
    let arriving = arriving(TapEnds(taps), arrivals, served, serves);
    let rejoined = futures::stream::unfold(rejoined, |mut rx| async move {
        rx.recv().await.map(|client| (client, rx))
    });
    let clients = futures::stream::select(arriving, Box::pin(rejoined));
    ready(
        audience,
        Recording::to_log(RECORDS_CHECK),
        Box::pin(clients),
    )
    .await
}

/// Each arriving peer's ends, followed through the pairs a recovery restores, admitted with
/// whether it is in the audience as it arrives.
fn arriving(
    ends: TapEnds,
    arrivals: UnboundedReceiver<u64>,
    served: Served,
    serves: impl Fn(u64) -> bool + Send + 'static,
) -> impl Stream<Item = Client> + Unpin {
    Box::pin(futures::stream::unfold(
        (ends, arrivals, served, serves),
        |(mut ends, mut arrivals, served, serves)| async move {
            loop {
                let peer = arrivals.recv().await?;
                if let Ok((source, sink)) = ends.take(peer) {
                    let client = served.admit(peer, serves(peer), source, sink);
                    return Some((client, (ends, arrivals, served, serves)));
                }
            }
        },
    ))
}
