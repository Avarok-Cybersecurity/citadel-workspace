//! Two contacts on one supervised agent register to each other and open their chat: both
//! windows declare interest at once, or the second only once the first's dial reached it.
//!
//! Workspace #382 (reconnect-one-c2s): right after such an open, the server ended the pair's
//! routes on an "already connected" refusal of a duplicate accept, both ends shut the channel,
//! and the first message was lost. The open must leave one channel that stays up and carries
//! messages both ways.

#[cfg(test)]
mod tests {
    use crate::common::slow_downlink::slow_downlink;
    use crate::common::turn_harness::message_one_way;
    use crate::common::{
        register_p2p, server_info_skip_cert_verification, sessions_on_one_configured_service,
        sessions_on_one_supervised_service, setup_log, PeerHandle,
    };
    use citadel_internal_service::kernel::test_seams::{DialSeam, InProtocol};
    use citadel_internal_service::AGENT_SUPERVISOR;
    use citadel_internal_service_types::{
        ConfigCommand, InternalServiceRequest, InternalServiceResponse,
    };
    use citadel_sdk::prelude::*;
    use futures::future::BoxFuture;
    use futures::FutureExt;
    use std::error::Error;
    use std::sync::{Arc, OnceLock};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tokio::sync::Notify;
    use uuid::Uuid;

    fn interest(session_cid: u64, peer_cid: u64) -> InternalServiceRequest {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
        InternalServiceRequest::ConnectionManagement {
            request_id: Uuid::new_v4(),
            management_command: ConfigCommand::Interest {
                session_cid,
                peer_cid,
                until: now.as_millis() as u64 + 60_000,
            },
        }
    }

    /// What `handle` hears about `peer` within `window`: (connected, disconnected). The window
    /// is long enough for a duplicate accept to be answered and its refusal relayed.
    async fn heard(handle: &mut PeerHandle, peer: u64, window: Duration) -> (u32, u32) {
        let (mut up, mut down) = (0, 0);
        let deadline = tokio::time::Instant::now() + window;
        while let Ok(Some(r)) = tokio::time::timeout_at(deadline, handle.1.recv()).await {
            match r {
                InternalServiceResponse::PeerConnectSuccess(s) if s.peer_cid == peer => up += 1,
                InternalServiceResponse::DisconnectNotification(n) if n.peer_cid == Some(peer) => {
                    down += 1
                }
                _ => {}
            }
        }
        (up, down)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_crossed_open_after_registering_keeps_its_channel() -> Result<(), Box<dyn Error>> {
        setup_log();
        let mut dropped = Vec::new();
        // Round 0: both declare interest at once. Round 1: B declares it once A's dial reached it.
        for round in 0..2 {
            let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
            tokio::task::spawn(server);
            let tag = format!("crossed-open-{round}");
            let (_, mut sessions) =
                sessions_on_one_supervised_service(&tag, &[server_addr; 2], Some(AGENT_SUPERVISOR))
                    .await?;
            let mut b = sessions.remove(1);
            let mut a = sessions.remove(0);
            let settings = default_session_security_settings();
            register_p2p(
                &mut a.0,
                &mut a.1,
                a.2,
                &mut b.0,
                &mut b.1,
                b.2,
                settings,
                None::<PreSharedKey>,
            )
            .await?;
            a.0.send(interest(a.2, b.2))?;
            if round == 1 {
                while let Some(r) = b.1.recv().await {
                    if matches!(r, InternalServiceResponse::PeerConnectNotification(_)) {
                        break;
                    }
                }
            }
            b.0.send(interest(b.2, a.2))?;
            let (cid_a, cid_b) = (a.2, b.2);
            let (ha, hb) = tokio::join!(
                heard(&mut a, cid_b, Duration::from_secs(3)),
                heard(&mut b, cid_a, Duration::from_secs(3))
            );
            println!("[crossed-open] round {round}: a {ha:?} b {hb:?}");
            if ha.1 + hb.1 > 0 {
                dropped.push(round);
            }
            message_one_way(&a.0, a.2, &mut b.1, b.2).await;
            message_one_way(&b.0, b.2, &mut a.1, a.2).await;
        }
        assert!(
            dropped.is_empty(),
            "the channel dropped after the open in rounds {dropped:?}"
        );
        Ok(())
    }

    /// Holds the one dial `held` names until its peer's protocol is connected to the dialler,
    /// and says when it got there.
    #[derive(Default)]
    struct HoldDial {
        held: OnceLock<(u64, u64)>,
        reached: Notify,
    }

    impl DialSeam for HoldDial {
        fn before_post(
            &self,
            cid: u64,
            peer_cid: u64,
            in_protocol: InProtocol,
        ) -> BoxFuture<'static, ()> {
            if self.held.get() != Some(&(cid, peer_cid)) {
                return async {}.boxed();
            }
            self.reached.notify_one();
            // Posted once the peer's protocol holds its connection to this session.
            async move {
                while !in_protocol(peer_cid, cid).await {
                    tokio::time::sleep(Duration::from_millis(1)).await;
                }
            }
            .boxed()
        }

        fn before_answer(
            &self,
            _cid: u64,
            _peer_cid: u64,
            _path: tokio::sync::watch::Receiver<P2pPathStatus>,
        ) -> BoxFuture<'static, ()> {
            async {}.boxed()
        }
    }

    /// Longer than B's dial takes to reach A and be answered, so A's accept reaches B in the
    /// same moment as the last stage of B's own exchange.
    const B_DOWNLINK: Duration = Duration::from_millis(400);

    /// CI (agent, 1 run in 21): B's own dial to A, posted before B's exchange finished, reached
    /// A only once A's connection was up. A's protocol passed it up (it had no dial of its own
    /// left), and the agent accepted it. B, connected by then, refused that accept, and the
    /// refusal ended B's dial before the live exchange handed it its channel: the channel,
    /// delivered to nobody, closed the connection. Here every run: B's dial is held between
    /// its boundary check and its posting until A's protocol holds the connection, and what the
    /// server sends B runs `B_DOWNLINK` late, so B posts before it reads the last stage of its
    /// exchange and A's accept reaches B right after it.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_dial_that_reaches_a_connected_peer_leaves_the_channel_up(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        let seam = Arc::new(HoldDial::default());
        let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
        tokio::task::spawn(server);
        let installed = seam.clone();
        let b_server = slow_downlink(server_addr, B_DOWNLINK).await?;
        let (_, mut sessions) = sessions_on_one_configured_service(
            "held-dial",
            &[server_addr, b_server],
            move |service| {
                service
                    .with_supervisor(AGENT_SUPERVISOR)
                    .with_dial_seam(installed)
            },
        )
        .await?;
        let mut b = sessions.remove(1);
        let mut a = sessions.remove(0);
        let settings = default_session_security_settings();
        let (cid_a, cid_b) = (a.2, b.2);
        register_p2p(
            &mut a.0,
            &mut a.1,
            cid_a,
            &mut b.0,
            &mut b.1,
            cid_b,
            settings,
            None::<PreSharedKey>,
        )
        .await?;
        seam.held.set((cid_b, cid_a)).expect("set once");
        // B decides to dial while nothing is connected, and is held before posting.
        b.0.send(interest(cid_b, cid_a))?;
        tokio::time::timeout(Duration::from_secs(10), seam.reached.notified())
            .await
            .map_err(|_| "B's dial never reached the seam")?;
        // A dials and B's agent accepts. The moment A's protocol holds the connection, B's
        // dial is posted: before B reads the last stage of its exchange, which runs late.
        a.0.send(interest(cid_a, cid_b))?;
        let (ha, hb) = tokio::join!(
            heard(&mut a, cid_b, Duration::from_secs(5)),
            heard(&mut b, cid_a, Duration::from_secs(5))
        );
        println!("[held-dial] a {ha:?} b {hb:?}");
        assert_eq!(
            (ha.1, hb.1),
            (0, 0),
            "the live channel was dropped by the late dial: a {ha:?} b {hb:?}"
        );
        message_one_way(&a.0, cid_a, &mut b.1, cid_b).await;
        message_one_way(&b.0, cid_b, &mut a.1, cid_a).await;
        Ok(())
    }
}
