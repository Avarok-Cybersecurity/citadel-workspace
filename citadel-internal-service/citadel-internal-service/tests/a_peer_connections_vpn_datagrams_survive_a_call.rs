//! A peer connection's VPN datagrams are taken from its UDP channel when the channel arrives
//! (kernel/vpn/taps.rs): a call splits the channel, and a split drops them. Each side's pair
//! carries a frame to the other, and a call on the same connection still starts.
//!
//! Control: skip `tap_offer` in `upsert_peer_connection` → no pair waits and the first
//! assertion fails.

#[cfg(all(test, feature = "vpn"))]
mod tests {
    use crate::common::media_open::open_media_with;
    use crate::common::{
        connect_p2p_with_udp, register_p2p, server_info_skip_cert_verification,
        sessions_on_one_configured_service, setup_log,
    };
    use bytes::BytesMut;
    use citadel_sdk::prelude::*;
    use citadel_sdk::vpn::Packet;
    use futures::{SinkExt, StreamExt};
    use std::error::Error;
    use std::sync::Arc;
    use std::time::Duration;

    const WAIT: Duration = Duration::from_secs(30);

    #[tokio::test(flavor = "multi_thread")]
    async fn each_sides_pair_carries_a_frame_and_a_call_still_starts() -> Result<(), Box<dyn Error>>
    {
        setup_log();
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let service = Arc::new(citadel_io::Mutex::new(None));
        let slot = service.clone();
        let (_, mut sessions) = sessions_on_one_configured_service(
            "vpn-taps",
            &[server_addr, server_addr],
            move |configured| {
                *slot.lock() = Some(configured.clone());
                configured
            },
        )
        .await?;
        let service = service.lock().clone().expect("the service");
        let mut b = sessions.remove(1);
        let mut a = sessions.remove(0);
        let (cid_a, cid_b) = (a.2, b.2);
        let settings = default_session_security_settings();
        register_p2p(
            &mut a.0, &mut a.1, cid_a, &mut b.0, &mut b.1, cid_b, settings, None,
        )
        .await?;
        connect_p2p_with_udp(
            &mut a.0,
            &mut a.1,
            cid_a,
            &mut b.0,
            &mut b.1,
            cid_b,
            settings,
            None,
            UdpMode::Enabled,
        )
        .await?;

        let taken = |cid, peer| {
            let service = service.clone();
            async move {
                loop {
                    if let Some(pair) = service.take_vpn_datagrams_of(cid, peer) {
                        return pair;
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
        };
        let at_a = tokio::time::timeout(WAIT, taken(cid_a, cid_b)).await?;
        let at_b = tokio::time::timeout(WAIT, taken(cid_b, cid_a)).await?;
        let ((mut a_in, mut a_out), (mut b_in, mut b_out)) = (at_a, at_b);

        // The frames go on repeating: a datagram can be lost before the path settles.
        for (from, to, frame) in [
            (&mut a_out, &mut b_in, "a to b"),
            (&mut b_out, &mut a_in, "b to a"),
        ] {
            let arrived = tokio::time::timeout(WAIT, async {
                loop {
                    from.send(Packet(BytesMut::from(frame.as_bytes()))).await?;
                    if let Ok(Some(got)) =
                        tokio::time::timeout(Duration::from_millis(200), to.next()).await
                    {
                        return Ok::<_, Box<dyn Error>>(got?);
                    }
                }
            })
            .await??;
            assert_eq!(&arrived.0[..], frame.as_bytes());
        }

        let opened = open_media_with(&a.0, &mut a.1, cid_a, cid_b, None, WAIT).await;
        let opened = opened
            .result
            .unwrap_or_else(|failed| panic!("the call did not start: {}", failed.message));
        assert_eq!(opened.peer_cid, cid_b);
        Ok(())
    }
}
