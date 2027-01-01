//! A connection that ends gives its TURN allocation back to the relay on both ends, while each
//! end's session with its server lives on. A managed pair's route once kept its own QUIC
//! connection open (the reader of its datagrams held it), and with it the allocation, refreshed
//! for as long as the process ran: every connection made through a relay left one behind, and a
//! member may hold only so many.
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it
//! -E 'test(/a_closed_connection_gives/)' --run-ignored all`.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::coturn::{Coturn, PASSWORD, USER};
    use crate::relay_pair::pair::*;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_info, wait_for_peers};
    use rstest::rstest;
    use std::sync::Arc;
    use std::time::Duration;

    /// The peer hears of the end through the server, and then each end's release crosses to the
    /// relay (`TURN_RELEASE_TIMEOUT`).
    const GIVEN_BACK_WITHIN: Duration = Duration::from_secs(10);

    fn legacy() -> LinkManagerMode {
        LinkManagerMode::Legacy
    }

    fn production() -> LinkManagerMode {
        LinkManagerMode::production().unwrap()
    }

    #[rstest]
    #[case::legacy(legacy)]
    #[case::managed(production)]
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_closed_connection_gives_its_relay_back(#[case] mode: fn() -> LinkManagerMode) {
        let coturn = Coturn::start(Duration::from_secs(600));
        let relay = TurnRelayConfig::new(
            vec![TurnServerCredential::new(&coturn.url("udp"), USER, PASSWORD, None).unwrap()],
            TurnPolicy::RelayOnly,
        );
        run_pair_with(
            server_info::<StackedRatchet>(),
            Some(relay),
            UdpMode::Enabled,
            Arc::new(|me, conn: PeerConnectSuccess<StackedRatchet>| {
                Box::pin(async move {
                    let cell = conn.channel.p2p_path_cell();
                    assert_eq!(cell.ensure_direct().await.unwrap(), P2pPath::Turn);
                    wait_for_peers().await;
                    assert!(
                        !all_turn_allocations_released(Duration::from_millis(200)).await,
                        "peer {me}: the route holds an allocation"
                    );
                    wait_for_peers().await;
                    if me == 0 {
                        conn.remote.disconnect().await.unwrap();
                    }
                    let mut changes = conn.channel.path_changes();
                    changes.wait_for(|s| s.closed).await.expect("cell gone");
                    // As an application does whose connection ended.
                    drop(conn);
                    assert!(
                        all_turn_allocations_released(GIVEN_BACK_WITHIN).await,
                        "peer {me}: an allocation outlived its connection"
                    );
                    wait_for_peers().await;
                })
            }),
            Arc::new(|_, _| {}),
            mode,
        )
        .await;
    }
}
