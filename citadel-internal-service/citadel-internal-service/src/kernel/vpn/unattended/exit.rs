//! The unattended exit: each peer's VPN end, taken as its pair arrives, admitted ([`Served`])
//! with whether it is in the audience now, and served by the SDK's exit, with the clients joined
//! again. Where their traffic leaves is the binary's egress ([`super::egress`]).

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::{Audience, CloseReason, MAX_ASKED};
use citadel_sdk::vpn::{Ended, Recording};
use futures::{Stream, StreamExt};
use parking_lot::Mutex;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::UnboundedReceiver;

use super::again::Halt;
use super::audience::{now_ms, serves_arrival, Who};
use super::egress::{ExitEgress, ReadyExit};
use super::served::{Client, Served};

use crate::kernel::negotiation::ExitSays;
use crate::kernel::vpn::startup::ExitRole;
use crate::kernel::vpn::tap_udp::VpnTaps;
use crate::kernel::vpn::tunnel::agent_ports::TapEnds;
use crate::kernel::vpn::tunnel::ports::CitadelEnds;
use crate::kernel::CitadelWorkspaceService;

/// How often the exit looks for a finished day to write its members' lines.
const RECORDS_CHECK: Duration = Duration::from_secs(60);

/// Serves the session's peers through `ready`, to `audience`, until the egress ends. Whether a
/// peer is in it is `serves`, asked as its pair arrives.
pub(super) async fn serve<F: Future<Output = Result<(), CloseReason>> + Send + 'static>(
    audience: Audience,
    taps: VpnTaps,
    (served, rejoined): (Served, UnboundedReceiver<Client>),
    serves: impl Fn(u64) -> F + Send + 'static,
    ready: ReadyExit,
) -> std::io::Result<Ended> {
    let arrivals = taps.lock().arrivals();
    let arriving = arriving(taps, arrivals, served, serves);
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
/// whether it is in the audience. Peers are asked about side by side, as many as an exit may name:
/// one whose verdict is slow holds up no other. The pair is taken once the answer is in, so a
/// newer one that came meanwhile is the one served.
fn arriving<F: Future<Output = Result<(), CloseReason>> + Send + 'static>(
    taps: VpnTaps,
    arrivals: UnboundedReceiver<u64>,
    served: Served,
    serves: impl Fn(u64) -> F + Send + 'static,
) -> impl Stream<Item = Client> + Unpin {
    let peers = futures::stream::unfold(arrivals, |mut arrivals| async move {
        arrivals.recv().await.map(|peer| (peer, arrivals))
    });
    let admitted = peers
        .map(move |peer| {
            let (mut ends, served, serves) = (TapEnds(taps.clone()), served.clone(), serves(peer));
            async move {
                let standing = serves.await;
                let (source, sink) = ends.take(peer).ok()?;
                let client = served.admit(peer, standing.is_ok(), source, sink);
                // Ended before its ask is read: the exit answers every client outside the audience
                // that it is not for it, which ends a tunnel for good, and the server has not said
                // so. It asks again, and a yes that comes later joins it again.
                if standing == Err(CloseReason::CouldNotCheck) {
                    served.end(peer, CloseReason::CouldNotCheck).await;
                }
                Some(client)
            }
        })
        .buffer_unordered(MAX_ASKED)
        .filter_map(futures::future::ready);
    Box::pin(admitted)
}

/// Says `exit`, or that none runs, on session `me`'s lanes.
fn say_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    exit: Option<ExitSays>,
) {
    if let Some(conn) = this.server_connection_map.write().get_mut(&me) {
        conn.hellos.set_exit(exit);
    }
}

/// The exit, served through `egress` until it ends; the reason is logged.
pub(super) fn serve_exit<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    (exit, egress): (ExitRole, &dyn ExitEgress),
    (who, named): (Arc<Mutex<Who>>, Arc<tokio::sync::Notify>),
    clients: (Served, tokio::sync::mpsc::UnboundedReceiver<Client>),
) -> Result<tokio::task::JoinHandle<()>, Halt> {
    let ready = egress.ready(&exit).map_err(Halt::Final)?;
    let taps = {
        let sessions = this.server_connection_map.read();
        let conn = sessions
            .get(&me)
            .ok_or_else(|| Halt::NotNow("the session ended as it began".into()))?;
        conn.vpn_taps.clone()
    };
    let (audience, users, asks) = {
        let who = who.lock();
        (who.audience(), who.users(now_ms()), who.asks())
    };
    let offer = exit.offer(audience.clone());
    say_exit(this, me, Some(ExitSays { offer, users, asks }));
    let serves = move |peer| {
        let (who, named) = (who.clone(), named.clone());
        async move { serves_arrival(&who, &named, peer).await }
    };
    let this = this.clone();
    Ok(crate::rt::spawn(async move {
        match serve(audience, taps, clients, serves, ready).await {
            Ok(ended) => {
                log::error!(target: "citadel", "[VPN] unattended: the exit ended: {ended:?}")
            }
            Err(why) => {
                log::error!(target: "citadel", "[VPN] unattended: the exit did not start: {why}")
            }
        }
        say_exit(&this, me, None);
    }))
}
