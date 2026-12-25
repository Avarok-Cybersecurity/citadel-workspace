//! A client-server connection's negotiation lane (`C2S_NEGOTIATION_SINCE`): each end's Hello,
//! with its VPN roles, reaches the other, and a Hello sent again when a role changes replaces the
//! one the other end holds (docs/plans/vpn/03-roles-and-capabilities.md).
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use citadel_io::tokio;
    use citadel_io::tokio::sync::{mpsc, oneshot};
    use citadel_sdk::citadel_negotiation::{Hello, VpnRoles};
    use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
    use citadel_sdk::prefabs::client::ServerConnectionSettingsBuilder;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::server_info_reactive;
    use std::sync::Arc;
    use std::time::Duration;

    const EXIT: VpnRoles = VpnRoles {
        relay: false,
        server: true,
    };
    const RELAY: VpnRoles = VpnRoles {
        relay: true,
        server: false,
    };

    fn hello(roles: VpnRoles) -> Hello {
        Hello::new(*citadel_proto::constants::PROTOCOL_VERSION, Vec::new()).with_vpn_roles(roles)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn roles_cross_both_ways_and_a_changed_role_replaces_the_last() {
        citadel_logging::setup_log();
        // What the server heard: each of the client's Hellos, in order.
        let (heard_tx, mut heard) = mpsc::unbounded_channel::<VpnRoles>();
        let (done_tx, done_rx) = oneshot::channel::<()>();
        let done = Arc::new(citadel_io::Mutex::new(Some(done_rx)));
        let (server_node, server_addr) = server_info_reactive::<_, _, StackedRatchet>(
            move |mut connection| {
                let heard = heard_tx.clone();
                let done = done.lock().take();
                async move {
                    let mut channel = connection.take_channel().unwrap();
                    let lane = channel.open_negotiation(hello(EXIT))?;
                    let mut seen = 0;
                    for _ in 0..2 {
                        let (count, peer) = lane.peer_hello_after(seen).await?;
                        seen = count;
                        let _ = heard.send(peer.vpn_roles());
                    }
                    if let Some(done) = done {
                        let _ = done.await;
                    }
                    drop(channel);
                    Ok(())
                }
            },
            |_| {},
        );
        let name = format!("vr_{}", &uuid::Uuid::new_v4().to_string()[..8]);
        let settings =
            ServerConnectionSettingsBuilder::<StackedRatchet, _>::credentialed_registration(
                server_addr,
                name.as_str(),
                name.as_str(),
                "password123",
                CertVerification::SelfSignedAccepted,
            )
            .with_udp_mode(UdpMode::Disabled)
            .build()
            .unwrap();
        let kernel =
            SingleClientServerConnectionKernel::new(settings, move |mut conn| async move {
                let mut channel = conn.take_channel().unwrap();
                let lane = channel.open_negotiation(hello(VpnRoles::OFF))?;
                let (_, server) = lane.peer_hello_after(0).await?;
                assert_eq!(
                    server.vpn_roles(),
                    EXIT,
                    "the server's roles reached the client"
                );
                assert_eq!(heard.recv().await, Some(VpnRoles::OFF));
                lane.resend_hello(hello(RELAY))?;
                assert_eq!(
                    heard.recv().await,
                    Some(RELAY),
                    "the changed role replaced the last"
                );
                let _ = done_tx.send(());
                drop(channel);
                conn.shutdown_kernel().await
            });
        let client_node = citadel_sdk::test_common::node_builder()
            .with_link_manager(LinkManagerMode::Legacy)
            .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
            .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
            .build(kernel)
            .unwrap();
        let task = async move {
            tokio::select! {
                res = server_node => Err(NetworkError::msg(format!("server ended: {:?}", res.map(|_| ())))),
                res = client_node => res.map(|_| ()),
            }
        };
        // A hang guard, not a latency assertion.
        citadel_io::time::runnable_timeout(Duration::from_secs(120), task)
            .await
            .expect("test timed out")
            .expect("the client finishes");
    }
}
