#![cfg(not(target_family = "wasm"))]
//! A session's datagram channel on a punched socket moves onto a fresh punch when its link heals.
//! The session signs in with UDP over TCP, through a proxy, and its channel rides the socket the
//! pre-connect punched. The proxy then cuts the link; the client heals over a new connection, and
//! the channel the application already holds moves onto a socket both ends punched again (after
//! riding the stream while they punched), and echoes there.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::link_kill::KillableProxy;
    use crate::common::wt_datagrams::{echoes, moved_onto, take_udp, udp_echo_server, PATIENCE};
    use citadel_io::tokio;
    use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
    use citadel_sdk::prefabs::client::ServerConnectionSettingsBuilder;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{localhost_link_policy, managed, server_test_node, ManualClock};
    use uuid::Uuid;

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_punched_channel_moves_onto_a_fresh_punch_after_a_heal() {
        citadel_logging::setup_log();
        let (server, server_addr) = server_test_node(udp_echo_server(), |builder| {
            let _ = builder
                .with_backend(BackendType::InMemory)
                .with_link_manager(managed(ManualClock::new()));
        });
        let proxy = KillableProxy::start(server_addr).await;
        let username = format!("pch_{}", &Uuid::new_v4().to_string()[..8]);
        let cutter = proxy.clone();
        let settings =
            ServerConnectionSettingsBuilder::<StackedRatchet, _>::credentialed_registration(
                proxy.addr,
                username.as_str(),
                username.as_str(),
                "password123",
                CertVerification::SelfSignedAccepted,
            )
            .with_udp_mode(UdpMode::Enabled)
            .build()
            .unwrap();
        let kernel =
            SingleClientServerConnectionKernel::new(settings, move |mut conn| async move {
                let udp = take_udp(&mut conn).await.expect("no punched channel");
                let (tx, mut rx) = udp.split();
                assert_eq!(tx.carrier(), (DatagramCarrier::Punched, 0));
                assert!(
                    echoes(&tx, &mut rx, b"before").await,
                    "no echo before the cut"
                );
                let links = cutter.count();
                cutter.cut();
                tokio::time::timeout(PATIENCE, cutter.accepted(links + 1))
                    .await
                    .expect("the client never healed");
                let after = moved_onto(&tx, DatagramCarrier::Punched, 0).await;
                assert_eq!(
                    after.0,
                    DatagramCarrier::Punched,
                    "never punched again: {after:?}"
                );
                assert!(
                    echoes(&tx, &mut rx, b"after").await,
                    "no echo on the new punch"
                );
                conn.shutdown_kernel().await
            });
        let links = ManagedLinks::new(ManualClock::new(), localhost_link_policy()).unwrap();
        let client = citadel_sdk::test_common::node_builder()
            .with_direct_path(DirectPathPolicy::CONSERVATIVE)
            .with_link_manager(LinkManagerMode::Managed(links))
            .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
            .build(kernel)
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
