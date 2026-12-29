//! The agent's one Hello (kernel/negotiation.rs) on both kinds of connection: each session
//! opens its client-server link's lane and every peer channel's with its roles, and a role the
//! account turns on (Volunteer Mode's VPN relay) is said again on both.
//!
//! Control: skip `negotiation::open` in `sign_in::open` and in the two peer sites → the agent
//! has no lanes and every assertion here fails.

#[cfg(test)]
mod tests {
    use crate::common::{
        connect_p2p, register_p2p, server_info_reactive_skip_cert_verification,
        sessions_on_one_configured_service, setup_log,
    };
    use citadel_internal_service_types::{
        InternalServiceRequest, InternalServiceResponse, VolunteerMode, VolunteerSettings,
    };
    use citadel_sdk::citadel_negotiation::{Hello, VpnRoles};
    use citadel_sdk::prelude::*;
    use std::error::Error;
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::sync::mpsc;
    use uuid::Uuid;

    const EXIT: VpnRoles = VpnRoles {
        relay: false,
        server: true,
    };
    const RELAY: VpnRoles = VpnRoles {
        relay: true,
        server: false,
    };
    const WAIT: Duration = Duration::from_secs(30);

    #[tokio::test(flavor = "multi_thread")]
    async fn roles_cross_both_kinds_and_a_turned_on_relay_is_said_again(
    ) -> Result<(), Box<dyn Error>> {
        setup_log();
        // Every Hello the server heard on any client's link, in order.
        let (heard_tx, mut heard) = mpsc::unbounded_channel::<VpnRoles>();
        let (server, server_addr) =
            server_info_reactive_skip_cert_verification::<_, _, StackedRatchet>(
                move |mut connection| {
                    let heard = heard_tx.clone();
                    async move {
                        let mut channel = connection.take_channel().expect("a channel");
                        let hello =
                            Hello::new(*citadel_proto::constants::PROTOCOL_VERSION, Vec::new())
                                .with_vpn_roles(EXIT);
                        let lane = channel.open_negotiation(hello)?;
                        let _halves = channel.split();
                        let mut seen = 0;
                        while let Ok((count, hello)) = lane.peer_hello_after(seen).await {
                            seen = count;
                            let _ = heard.send(hello.vpn_roles());
                        }
                        Ok(())
                    }
                },
                |_| {},
            );
        tokio::task::spawn(server);

        let service = Arc::new(citadel_io::Mutex::new(None));
        let slot = service.clone();
        let (_, mut sessions) = sessions_on_one_configured_service(
            "vpn-roles",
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

        // Client-server: each session said no roles, and heard the server's.
        for _ in 0..2 {
            let said = tokio::time::timeout(WAIT, heard.recv())
                .await?
                .expect("heard");
            assert_eq!(said, VpnRoles::OFF);
        }
        for cid in [cid_a, cid_b] {
            let lane = service.server_lane_of(cid).expect("a client-server lane");
            let theirs = tokio::time::timeout(WAIT, lane.peer_hello()).await??;
            assert_eq!(theirs.vpn_roles(), EXIT, "session {cid}");
        }

        let settings = default_session_security_settings();
        register_p2p(
            &mut a.0, &mut a.1, cid_a, &mut b.0, &mut b.1, cid_b, settings, None,
        )
        .await?;
        connect_p2p(
            &mut a.0, &mut a.1, cid_a, &mut b.0, &mut b.1, cid_b, settings, None,
        )
        .await?;
        // Peer: each side's lane holds the other's Hello, saying no roles.
        let a_hears_b = service.peer_lane_of(cid_a, cid_b).expect("a's lane to b");
        let (seen, first) = tokio::time::timeout(WAIT, a_hears_b.peer_hello_after(0)).await??;
        assert_eq!(first.vpn_roles(), VpnRoles::OFF);
        let b_hears_a = service.peer_lane_of(cid_b, cid_a).expect("b's lane to a");
        let theirs = tokio::time::timeout(WAIT, b_hears_a.peer_hello()).await??;
        assert_eq!(theirs.vpn_roles(), VpnRoles::OFF);

        // b turns its VPN relay on: said again to the server and to a.
        let relaying = VolunteerSettings {
            mode: VolunteerMode {
                enabled: true,
                vpn_relay: true,
                ..VolunteerMode::OFF
            },
            ..VolunteerSettings::UNCHOSEN
        };
        b.0.send(InternalServiceRequest::SetVolunteerSettings {
            request_id: Uuid::new_v4(),
            cid: cid_b,
            settings: relaying,
        })?;
        loop {
            match tokio::time::timeout(WAIT, b.1.recv())
                .await?
                .expect("an answer")
            {
                InternalServiceResponse::VolunteerSettings(_) => break,
                InternalServiceResponse::VolunteerSettingsFailure(failure) => {
                    panic!("not saved: {}", failure.message)
                }
                _ => continue,
            }
        }
        let said = tokio::time::timeout(WAIT, heard.recv())
            .await?
            .expect("heard");
        assert_eq!(said, RELAY, "the server hears the relay");
        let (_, again) = tokio::time::timeout(WAIT, a_hears_b.peer_hello_after(seen)).await??;
        assert_eq!(again.vpn_roles(), RELAY, "the peer hears the relay");
        Ok(())
    }
}
