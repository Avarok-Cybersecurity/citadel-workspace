#![cfg(not(target_family = "wasm"))]
//! A session's datagram channel on a punched socket moves onto a fresh punch when its link heals.
//! The session signs in with UDP over TCP, through a proxy, and its channel rides the socket the
//! pre-connect punched. The proxy then cuts the link; the client heals over a new connection, and
//! the channel the application already holds moves onto a socket both ends punched again (after
//! riding the stream while they punched), and echoes there.
//!
//! It is cut as soon as the first punch is in use, so what that punch still had to say on its way
//! out crosses the healed link while the second punch is coordinating: always, on a slow link; on
//! a quick one, when the machine is slow enough.
//! A link cut again while that second punch runs heals again and gets a third, after the second:
//! the channel moves onto each in turn, the same way at both ends, and echoes on the last.
//!
//! A link lost as the client signs in heals while the server's first punch may still run. That punch
//! goes on over the healed link, and the server then begins the second one the client waits for.
//!
//! Control: the first punch awaited in its packet's handler (`c2s_punch::FirstPunch::start`) → about
//! every second run of that test the server has no channel and the client's stays on the stream.
//! Control: an endpoint per punch (`c2s_punch::again` opening its own) → on the slow link the
//! second punch reads the first one's last frames as its peer's, and ends or never completes.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::heal_steps::Observed;
    use crate::common::journal_rig::next_step;
    use crate::common::link_kill::{link_delay::DelayProxy, KillableProxy};
    use crate::common::wt_datagrams::{echoes, moved_onto, take_udp, udp_echo_server, PATIENCE};
    use citadel_io::tokio;
    use citadel_io::tokio::sync::mpsc::UnboundedReceiver;
    use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
    use citadel_sdk::prefabs::client::ServerConnectionSettingsBuilder;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{localhost_link_policy, managed, server_test_node, ManualClock};
    use std::time::Duration;
    use uuid::Uuid;

    /// Test bound: each way, a long path's delay. A punch takes several round trips to coordinate.
    const SLOW: Duration = Duration::from_millis(40);

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_punched_channel_moves_onto_a_fresh_punch_after_a_heal() {
        punches_again_over(Duration::ZERO, Cuts::InUse(1)).await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_second_punch_on_a_slow_link_never_reads_the_first_ones_frames() {
        punches_again_over(SLOW, Cuts::InUse(1)).await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_heal_during_a_punch_punches_again_after_it() {
        punches_again_over(SLOW, Cuts::InUse(2)).await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_heal_before_an_end_has_its_channel_punches_again_at_both() {
        punches_again_over(SLOW, Cuts::AsItSignsIn).await;
    }

    /// When the link is cut.
    #[derive(Clone, Copy)]
    enum Cuts {
        /// So many times, the first once the channel echoes.
        InUse(u64),
        /// Once, as the client has its channel: what tells the server to open its own is still on
        /// the way, and is lost with the link.
        AsItSignsIn,
    }

    /// The heal's end, its later attempts let run at once: a resume sent ahead can be refused.
    async fn healed(steps: &mut UnboundedReceiver<LinkHealEvent>, clock: &ManualClock) {
        loop {
            match next_step(steps).await {
                HealStep::Reattached => return,
                HealStep::Failed {
                    next_retry_in: Some(wait),
                    ..
                } => clock.advance(wait),
                other => panic!("the link did not heal: {other:?}"),
            }
        }
    }

    /// The scenario of the module doc over a link `delay` long each way, cut `cuts` times: each
    /// later cut comes as soon as both ends have the heal before it, while the punch that heal
    /// began is still coordinating.
    async fn punches_again_over(delay: Duration, when: Cuts) {
        let (cuts, in_use) = match when {
            Cuts::InUse(cuts) => (cuts, true),
            Cuts::AsItSignsIn => (1, false),
        };
        citadel_logging::setup_log();
        let (server, server_addr) = server_test_node(udp_echo_server(), |builder| {
            let _ = builder
                .with_backend(BackendType::InMemory)
                .with_link_manager(managed(ManualClock::new()));
        });
        let (proxy, entrance) = if in_use {
            let proxy =
                KillableProxy::start(DelayProxy::start(server_addr, delay).await.addr).await;
            let entrance = proxy.addr;
            (proxy, entrance)
        } else {
            let proxy = KillableProxy::start(server_addr).await;
            let entrance = DelayProxy::start(proxy.addr, delay).await.addr;
            (proxy, entrance)
        };
        let username = format!("pch_{}", &Uuid::new_v4().to_string()[..8]);
        let cutter = proxy.clone();
        let settings =
            ServerConnectionSettingsBuilder::<StackedRatchet, _>::credentialed_registration(
                entrance,
                username.as_str(),
                username.as_str(),
                "password123",
                CertVerification::SelfSignedAccepted,
            )
            .with_udp_mode(UdpMode::Enabled)
            .build()
            .unwrap();
        let clock = ManualClock::new();
        let link_clock = clock.clone();
        let (steps_tx, mut steps) = tokio::sync::mpsc::unbounded_channel();
        let kernel =
            SingleClientServerConnectionKernel::new(settings, move |mut conn| async move {
                let udp = take_udp(&mut conn).await.expect("no punched channel");
                let (tx, mut rx) = udp.split();
                assert_eq!(tx.carrier(), (DatagramCarrier::Punched, 0));
                if in_use {
                    assert!(
                        echoes(&tx, &mut rx, b"before").await,
                        "no echo before the cut"
                    );
                }
                for cut in 1..=cuts {
                    cutter.cut();
                    healed(&mut steps, &clock).await;
                    if cut < cuts {
                        // An echo over the stream: the server has the client's confirmation of
                        // the heal. A link lost before that ends the session, punch or none.
                        assert!(
                            echoes(&tx, &mut rx, b"riding").await,
                            "no echo on the stream"
                        );
                        let riding = tx.carrier().0;
                        assert_eq!(riding, DatagramCarrier::Stream, "it punched already");
                    }
                }
                let after = moved_onto(&tx, DatagramCarrier::Punched, 0).await;
                assert_eq!(
                    after.0,
                    DatagramCarrier::Punched,
                    "never punched again: {after:?}"
                );
                if cuts > 1 {
                    // The punch the last cut interrupted, then the one that cut's heal began.
                    let last = moved_onto(&tx, DatagramCarrier::Punched, after.1).await;
                    assert!(
                        last.1 > after.1,
                        "no punch of the last heal's own: {last:?}"
                    );
                }
                assert!(
                    echoes(&tx, &mut rx, b"after").await,
                    "no echo on the new punch"
                );
                conn.shutdown_kernel().await
            });
        let links = ManagedLinks::new(link_clock, localhost_link_policy()).unwrap();
        let client = citadel_sdk::test_common::node_builder()
            .with_direct_path(DirectPathPolicy::CONSERVATIVE)
            .with_link_manager(LinkManagerMode::Managed(links))
            .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
            .build(Observed {
                inner: kernel,
                steps: steps_tx,
            })
            .unwrap();
        let run = async move {
            tokio::select! {
                res = server => panic!("the server ended first: {:?}", res.map(|_| ())),
                res = client => res.map(|_| ()),
            }
        };
        tokio::time::timeout(PATIENCE * 4, run)
            .await
            .expect("the test timed out")
            .expect("the session ran");
    }
}
