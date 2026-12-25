//! The unattended exit: each peer's VPN end, taken as its pair arrives, served by the SDK's exit.
//! The egress port is the caller's: `NftEgress` on Linux.

use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::os::EgressPort;
use citadel_sdk::vpn::{serve_exit, ClientStream, Ended, Recording};
use futures::Stream;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::UnboundedReceiver;

use super::answer::Acceptance;
use crate::kernel::vpn::startup::ExitRole;
use crate::kernel::vpn::tap_udp::VpnTaps;
use crate::kernel::vpn::tunnel::agent_ports::TapEnds;
use crate::kernel::vpn::tunnel::ports::CitadelEnds;

/// How often the forwarding switches the exit set are checked.
const FORWARDING_CHECK: Duration = Duration::from_secs(5);
/// How often the exit looks for a finished day to write its members' lines.
const RECORDS_CHECK: Duration = Duration::from_secs(60);

type Client = ClientStream<<TapEnds as CitadelEnds>::Source, <TapEnds as CitadelEnds>::Sink>;

/// Serves the session's peers through `exit` until the egress ends.
pub(super) async fn serve<P: EgressPort>(
    exit: &ExitRole,
    taps: VpnTaps,
    accepted: Arc<parking_lot::Mutex<Acceptance>>,
    port: P,
) -> std::io::Result<Ended> {
    let audience = Audience::Named(accepted.lock().cids());
    let arrivals = taps.lock().arrivals();
    let clients = clients(TapEnds(taps), arrivals, accepted);
    let recording = Recording::to_log(RECORDS_CHECK);
    serve_exit(
        exit.setup(audience, FORWARDING_CHECK, recording),
        port,
        clients,
    )
    .await
}

/// Each arriving peer's ends, followed through the pairs a recovery restores. Whether it is in
/// the audience is asked as it arrives: an account accepted later is.
fn clients(
    ends: TapEnds,
    arrivals: UnboundedReceiver<u64>,
    accepted: Arc<parking_lot::Mutex<Acceptance>>,
) -> impl Stream<Item = Client> + Unpin {
    Box::pin(futures::stream::unfold(
        (ends, arrivals, accepted),
        |(mut ends, mut arrivals, accepted)| async move {
            loop {
                let peer = arrivals.recv().await?;
                if let Some((source, sink)) = ends.take(peer) {
                    let client = ClientStream {
                        cid: peer,
                        in_audience: accepted.lock().accepts(peer),
                        source,
                        sink,
                    };
                    return Some((client, (ends, arrivals, accepted)));
                }
            }
        },
    ))
}
