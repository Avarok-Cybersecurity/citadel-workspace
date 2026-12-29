//! A volunteer turning its VPN relay off and on mid-tunnel: both ends' gates close within one word,
//! with the reason, while chat goes on; turned back on, VPN crosses the same tunnel again, with
//! no new admission.

use super::*;

async fn until(what: &str, done: impl Fn() -> bool) {
    let waited = tokio::time::timeout(BOUND, async {
        while !done() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    });
    waited.await.unwrap_or_else(|_| panic!("never: {what}"));
}

/// A connection of `end`'s on the route through B, following B's word as an attach does.
fn following(end: Arc<VolunteerHub>) -> P2pPathCell {
    let cell = on_turn(Some(RelayClass::Ours), gates(true));
    cell.set_attached(P2pRoute::PeerRelay, Default::default());
    drop(tokio::task::spawn_local(
        cell.clone().follow_volunteer(end, B, true),
    ));
    cell
}

#[tokio::test]
async fn the_volunteer_turning_vpn_relay_off_closes_both_ends_gates_and_on_reopens_them() {
    local(async {
        let w = tunnel_up_at(Settings::First, vpn_tag(), true).await;
        let mut r = route(&w, true).await;
        let (at_a, at_c) = (following(hub(&w.a, A)), following(hub(&w.c, C)));
        let open = || at_a.vpn_refusal().is_none() && at_c.vpn_refusal().is_none();
        until("both ends read B's word: on", open).await;

        w.b.start_with(false);
        let declines = Some(VpnPathRefusal::VolunteerNotRelaying {
            path: PathKind::PeerRelay,
        });
        let closed = || at_a.vpn_refusal() == declines && at_c.vpn_refusal() == declines;
        until("both ends refuse, with the reason", closed).await;
        r.a.0.send(packet(STREAM, 301)).await.unwrap();
        assert_eq!(delivered(&mut r).await, [301], "chat goes on");

        w.b.start_with(true);
        until("both ends read B's word: on again", open).await;
        send_both(&mut r).await;
        assert_eq!(delivered(&mut r).await, [301, 302], "on the same tunnel");
        let b = hub(&w.b, B);
        let tunnels = b.plane.node.lock().plane_mut().table().ends().len();
        assert_eq!(tunnels, 1, "no new admission");
    })
    .await
}

/// What a keeper records of the route it holds through B: it would carry VPN only with a VPN
/// channel and B's word on. Control: read `true` for the channel in `record_held_vpn` and the
/// route without one is said to carry VPN; read `true` for the word and B's off is ignored.
#[tokio::test]
async fn a_held_route_carries_vpn_only_with_a_channel_and_the_volunteer_relaying() {
    local(async {
        let w = tunnel_up_at(Settings::First, vpn_tag(), true).await;
        let at_a = hub(&w.a, A);
        let cell = on_turn(Some(RelayClass::Ours), gates(true));
        let carries = |channel| {
            cell.record_held_vpn(&at_a, B, channel);
            cell.held_carries_vpn()
        };
        until("A reads B's word: on", || at_a.relays_vpn(B)).await;
        assert!(carries(true), "a channel and the word on");
        assert!(!carries(false), "no channel");
        w.b.start_with(false);
        until("A reads B's word: off", || !at_a.relays_vpn(B)).await;
        assert!(!carries(true), "the word off");
    })
    .await
}
