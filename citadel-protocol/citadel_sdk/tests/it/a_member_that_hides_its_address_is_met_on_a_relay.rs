//! Two members that both hide their address (`proto::address_wish`) meet on a TURN relay: neither
//! is told where the other is, so the relay is asked to let in what the ends exchange themselves,
//! and nothing stands for "no address" but the unspecified one, which nobody dials or permits.
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it
//! -E 'test(/a_member_that_hides/)' --run-ignored all`.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", unix))]
mod tests {
    use crate::coturn::{Coturn, PASSWORD, USER};
    use crate::relay_pair::moves::*;
    use crate::relay_pair::pair::*;
    use citadel_io::egress::{Egress, Made, Side, Use};
    use citadel_io::tokio;
    use citadel_proto::test_hooks::kex::address_given_to;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_info, wait_for_peers};
    use std::io;
    use std::net::IpAddr;
    use std::os::fd::BorrowedFd;
    use std::sync::Arc;
    use std::time::Duration;

    /// Every account hides this computer's address.
    struct AllHide;

    impl Egress for AllHide {
        fn side(&self, _what: Option<Use>) -> Side {
            Side::Outside
        }
        fn making(&self, _side: Side, make: &mut dyn FnMut()) -> io::Result<()> {
            make();
            Ok(())
        }
        fn made(&self, _socket: BorrowedFd<'_>, _made: Made) -> io::Result<()> {
            Ok(())
        }
        fn restricted(&self) -> bool {
            false
        }
        fn hides_address_of(&self, _session_cid: u64) -> bool {
            true
        }
        fn offers(&self, _what: Option<Use>, _address: IpAddr) -> bool {
            true
        }
    }

    async fn one_end(me: usize, conn: PeerConnectSuccess<StackedRatchet>) {
        let cell = conn.channel.p2p_path_cell();
        reaches(&cell, P2pPath::Turn, me).await;
        let told = address_given_to(conn.channel.get_session_cid()).expect("told of its peer");
        assert!(told
            .peer_remote_addr_visible_from_server
            .ip()
            .is_unspecified());
        let (mut tx, mut rx) = conn.channel.split();
        wait_for_peers().await;
        stream_across(&mut tx, &mut rx, &cell, P2pPath::Turn, me, || ()).await;
        wait_for_peers().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn two_members_that_hide_their_addresses_talk_over_a_relay() {
        citadel_io::egress::install(Box::new(AllHide)).unwrap();
        let coturn = Coturn::start(Duration::from_secs(600));
        let relay = TurnServerCredential::new(&coturn.url("udp"), USER, PASSWORD, None).unwrap();
        run_pair_for(
            server_info::<StackedRatchet>(),
            Some(TurnRelayConfig::new(vec![relay], TurnPolicy::Fallback)),
            UdpMode::Enabled,
            Arc::new(|me, conn: PeerConnectSuccess<StackedRatchet>| Box::pin(one_end(me, conn))),
            Arc::new(|_, _| {}),
            |me, builder| node(me, builder, true, quick()),
            [Some(TrafficClass::Unreliable), None],
        )
        .await;
    }
}
