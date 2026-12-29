//! Media intent on the very first attempt (topology P3c). A connection made for a call
//! (`with_connect_intent(TrafficClass::Unreliable)` on either end) runs media's agreed order on
//! its first attempt, both ends alike: Direct by the owner's ranking (since 0.15.31, `1dbdf345f`),
//! TURN where both ends ask for relay-first. The control, with no intent, runs messaging's order
//! and attaches Direct.
//!
//! An application drains a relay it has stopped trusting (a workspace relay an admin disabled
//! or deleted) with `PathControl::drain_relay`: the call moves off it, make-before-break, with
//! nothing lost. Draining a relay the route is not on changes nothing (the control).
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it
//! -E 'test(/a_connection_made_for_a_call/)' --run-ignored all`.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", unix))]
mod tests {
    use crate::coturn::{Coturn, PASSWORD, USER};
    use crate::relay_pair::moves::*;
    use crate::relay_pair::pair::*;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_info, wait_for_peers};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// How both ends rank media's paths.
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Media {
        Owners,
        RelayFirst,
    }

    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Then {
        Nothing,
        /// Drain the relay the call is on, by the name its end allocated it under.
        DrainItsRelay,
        /// Drain a relay the call is not on.
        DrainAnother,
    }

    /// Each peer's first attempt: the path it attached.
    type Firsts = Arc<Mutex<[Option<P2pPath>; 2]>>;

    /// The name the workspace gave its relay, which an admin disables by.
    fn workspace_relay() -> TurnRelayIdentity {
        TurnRelayIdentity::new("workspace relay", None).unwrap()
    }

    /// The local coturn under the workspace's name for it.
    fn named_relay(url: &str) -> TurnRelayConfig {
        let server = TurnServerCredential::new(url, USER, PASSWORD, None)
            .unwrap()
            .with_priority(0)
            .with_relay(workspace_relay());
        TurnRelayConfig::new(vec![server], TurnPolicy::Fallback)
    }

    async fn run(media: Media, intent: Option<TrafficClass>, then: Then) -> [Option<P2pPath>; 2] {
        let coturn = Coturn::start(Duration::from_secs(600));
        let drained = Arc::new(AtomicUsize::new(0));
        let ends_drained = drained.clone();
        let firsts: Firsts = Default::default();
        let seen = firsts.clone();
        let observe = Arc::new(move |me: usize, outcome: PeerPathOutcome| {
            if outcome.outcome.attempt == 1 {
                seen.lock().unwrap()[me] = Some(outcome.outcome.path);
            }
        });
        run_pair_for(
            server_info::<StackedRatchet>(),
            Some(named_relay(&coturn.url("udp"))),
            UdpMode::Enabled,
            Arc::new(move |me, conn: PeerConnectSuccess<StackedRatchet>| {
                let drained = drained.clone();
                Box::pin(async move { one_end(media, intent, then, me, conn, &drained).await })
            }),
            observe,
            move |me, builder| match media {
                Media::Owners => node(me, builder, true, quick()),
                Media::RelayFirst => relay_first_node(me, builder, true, quick()),
            },
            [intent, None],
        )
        .await;
        // The end that allocated drains its route; the other relays through its peer's.
        let ends = ends_drained.load(Ordering::SeqCst);
        match then {
            Then::DrainItsRelay => assert!(ends >= 1, "no end was on the drained relay"),
            _ => assert_eq!(ends, 0),
        }
        let firsts = *firsts.lock().unwrap();
        firsts
    }

    async fn one_end(
        media: Media,
        intent: Option<TrafficClass>,
        then: Then,
        me: usize,
        conn: PeerConnectSuccess<StackedRatchet>,
        drained: &AtomicUsize,
    ) {
        let cell = conn.channel.p2p_path_cell();
        let first = match (intent, media) {
            (Some(TrafficClass::Unreliable), Media::RelayFirst) => P2pPath::Turn,
            _ => P2pPath::Direct,
        };
        reaches(&cell, first, me).await;
        wait_for_peers().await;
        if then == Then::Nothing {
            return;
        }
        let control = conn.channel.path_control();
        let hold = control.hold();
        let (mut tx, mut rx) = conn.channel.split();
        wait_for_peers().await;
        // Both ends drain by the workspace's name, as an agent told of the disable does.
        let relay = match then {
            Then::DrainItsRelay => workspace_relay(),
            _ => TurnRelayIdentity::new("disabled-elsewhere", None).unwrap(),
        };
        let drain = || {
            if control.drain_relay(&relay, DrainReason::PolicyChange) {
                drained.fetch_add(1, Ordering::SeqCst);
            }
        };
        match then {
            Then::DrainItsRelay => {
                stream_across(&mut tx, &mut rx, &cell, P2pPath::Direct, me, drain).await;
                stays(&cell, P2pPath::Direct, me).await;
            }
            _ => {
                drain();
                stays(&cell, P2pPath::Turn, me).await;
            }
        }
        wait_for_peers().await;
        drop(hold);
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_connection_made_for_a_call_attaches_turn_on_its_first_attempt() {
        let firsts = run(
            Media::RelayFirst,
            Some(TrafficClass::Unreliable),
            Then::Nothing,
        )
        .await;
        assert_eq!(firsts, [Some(P2pPath::Turn); 2]);
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn by_the_owners_ranking_a_connection_made_for_a_call_attaches_direct_first() {
        let intent = Some(TrafficClass::Unreliable);
        let firsts = run(Media::Owners, intent, Then::Nothing).await;
        assert_eq!(firsts, [Some(P2pPath::Direct); 2]);
    }

    /// The control: without an intent the first attempt runs messaging's order.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_connection_made_for_nothing_in_particular_attaches_direct_first() {
        let firsts = run(Media::RelayFirst, None, Then::Nothing).await;
        assert_eq!(firsts, [Some(P2pPath::Direct); 2]);
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_relay_an_admin_disabled_is_drained_and_the_call_moves_off_it() {
        run(
            Media::RelayFirst,
            Some(TrafficClass::Unreliable),
            Then::DrainItsRelay,
        )
        .await;
    }

    /// The control: draining a relay the call is not on leaves it where it is.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn draining_a_relay_the_call_is_not_on_changes_nothing() {
        run(
            Media::RelayFirst,
            Some(TrafficClass::Unreliable),
            Then::DrainAnother,
        )
        .await;
    }
}
