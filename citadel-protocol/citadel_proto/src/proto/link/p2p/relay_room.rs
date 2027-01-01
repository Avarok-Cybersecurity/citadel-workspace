//! Asks the relay under a VPN whether it takes more, now and then, and tells the selection
//! (`peer::p2p_select_full_relay`), which then tries a direct route. The end that allocated asks:
//! it has the credential. It asks only while its own answer can matter: something on the
//! connection wants VPN, the route is on a relay this end allocated on and the pair may go direct
//! at all.
//!
//! "Full" is two refusals, [`ASK_AGAIN`] apart, so a relay that was at its limit for a moment
//! drops nobody. The asks of many connections are spread over a quarter of [`ASK_EVERY`] each way:
//! those that hear of it first leave first, and once they made room the others hear "takes" and
//! stay. That is all the balancing there is.

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::watch;
use citadel_io::tokio::time::Instant;
use citadel_wire::udp_traversal::turn_relay::{
    room_on, RelayRoom, TurnPolicy, TurnServerCredential,
};

use super::context::{tls_of, P2pLinkContext};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::route_changes::RouteChanges;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::p2p_plan_refresh::stage_turn;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::random_bytes;

/// How often a relay is asked while a VPN runs over it.
pub(crate) const ASK_EVERY: Duration = Duration::from_secs(60);
/// How long after a first refusal it is asked again.
pub(crate) const ASK_AGAIN: Duration = Duration::from_secs(10);
/// How many refusals in a row say that it is full.
const REFUSALS: u32 = 2;

/// How many refusals in a row a relay gave.
#[derive(Default)]
struct Heard(u32);

impl Heard {
    fn hear(&mut self, said: RelayRoom) {
        match said {
            RelayRoom::Takes => self.0 = 0,
            RelayRoom::Full => self.0 = self.0.saturating_add(1),
            RelayRoom::Unsaid => {}
        }
    }

    fn is_full(&self) -> bool {
        self.0 >= REFUSALS
    }

    fn next_ask(&self, spread: f64) -> Duration {
        match self.0 {
            1..REFUSALS => ASK_AGAIN,
            _ => ASK_EVERY.mul_f64(0.75 + spread / 2.0),
        }
    }
}

/// `ask` asks the relay of `cell`'s route; `spread` says where in its spread an ask falls, in 0..1.
pub(crate) async fn run_room<A: Future<Output = RelayRoom>>(
    cell: P2pPathCell,
    peer_cid: u64,
    ask: impl Fn() -> A,
    spread: impl Fn() -> f64,
) {
    let mut wants = cell.move_slot().vpn_wants().subscribe();
    let mut route = cell.route_changes();
    let mut heard = Heard::default();
    let mut due: Option<Instant> = None;
    while !cell.is_closed() {
        let at = rides(&cell)
            .then(|| *due.get_or_insert_with(|| Instant::now() + heard.next_ask(spread())));
        let Some(at) = at else {
            (heard, due) = (Heard::default(), None);
            say(&cell, false, peer_cid);
            if !changed(&mut wants, &mut route).await {
                return;
            }
            continue;
        };
        citadel_io::tokio::select! {
            _ = citadel_io::tokio::time::sleep_until(at) => {}
            open = changed(&mut wants, &mut route) => match open {
                true => continue,
                false => return,
            },
        }
        heard.hear(ask().await);
        due = None;
        // The route may have left the relay meanwhile: then the answer is about another.
        say(&cell, heard.is_full() && rides(&cell), peer_cid);
    }
}

/// Returns at the next change of the want or the route; `false` once the connection ended.
async fn changed(wants: &mut watch::Receiver<usize>, route: &mut RouteChanges) -> bool {
    citadel_io::tokio::select! {
        seen = wants.changed() => seen.is_ok(),
        open = route.changed() => open,
    }
}

/// Whether a VPN is wanted on `cell` while its route is on a relay this end allocated on.
fn rides(cell: &P2pPathCell) -> bool {
    cell.move_slot().vpn_wants().wanted() && cell.get() == P2pPath::Turn && cell.relay().is_some()
}

fn say(cell: &P2pPathCell, full: bool, peer_cid: u64) {
    if cell.move_slot().vpn_wants().say_relay_full(full) && full {
        log::info!(target: "citadel", "[PathSelect] The relay under the VPN with {peer_cid} takes no more ({:?})", cell.relay());
        cell.select_slot().nudge();
    }
}

/// Asks for `ctx`'s pair until its connection ends; never, where the pair may not go direct.
pub(crate) async fn carry<R: Ratchet, T: PlatformOps>(ctx: Arc<P2pLinkContext<R, T>>) {
    let turn = ctx.turn.as_ref();
    if turn.is_none_or(|turn| turn.policy == TurnPolicy::RelayOnly) {
        return std::future::pending().await;
    }
    let ask = || async {
        let tls = CitadelSession::upgrade_weak(&ctx.session).and_then(|s| tls_of(&s));
        match server_of(&ctx) {
            Some(server) => room_on(&server, tls).await,
            None => RelayRoom::Unsaid,
        }
    };
    run_room(ctx.cell.clone(), ctx.peer_cid, ask, anywhere).await
}

/// Somewhere in 0..1.
fn anywhere() -> f64 {
    f64::from(u32::from_ne_bytes(random_bytes())) / f64::from(u32::MAX)
}

/// The server the current route is allocated on, with the newest credential there is.
fn server_of<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
) -> Option<TurnServerCredential> {
    let session = CitadelSession::upgrade_weak(&ctx.session)?;
    let config = stage_turn(&session, ctx.peer_cid, ctx.turn.as_ref())?;
    let relay = ctx.cell.relay()?;
    let transport = ctx.cell.relay_transport();
    config
        .servers
        .into_iter()
        .filter(|s| s.relay.as_ref() == Some(&relay))
        .find(|s| transport.is_none_or(|t| s.url.transport == t))
}

#[cfg(test)]
#[path = "relay_room_tests.rs"]
mod tests;
