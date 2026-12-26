//! "Test connection" for a workspace's own TURN server (kernel/workspace_relays/probe.rs): a real
//! Allocate per URL, timed, reported by position and transport. Its credentials never appear.
//!
//! The coturn case needs `turnserver` on PATH and is ignored by default, like peer_turn's:
//! `cargo nextest run -p citadel-internal-service --test integration workspace_turn_probe
//! --run-ignored all`.

#[cfg(test)]
mod tests {
    use crate::common::coturn::{Coturn, PASSWORD, USER};
    use crate::common::turn_harness::{dead_turn_url, unix_now};
    use citadel_internal_service::kernel::workspace_relays::probe::allocate_each;
    use citadel_internal_service::kernel::workspace_relays::WorkspaceRelays;
    use citadel_internal_service_types::{
        summarize_turn_test, IceServer, TurnTestAttempt, TurnTestTransport,
    };

    fn relays(urls: Vec<String>, password: &str) -> WorkspaceRelays {
        WorkspaceRelays {
            ice_servers: vec![IceServer {
                urls,
                username: Some(USER.into()),
                credential: Some(password.into()),
                label: None,
                region: None,
                priority: None,
                country: None,
            }],
            expires_at: unix_now() + 600,
            only_ours: false,
        }
    }

    fn report(attempts: &[TurnTestAttempt]) -> String {
        format!("{attempts:?} {:?}", summarize_turn_test(attempts))
    }

    #[ignore = "needs coturn (turnserver) on PATH"]
    #[tokio::test(flavor = "multi_thread")]
    async fn coturn_allocates_over_udp_and_tcp_and_the_report_names_no_secret() {
        let coturn = Coturn::start();
        let attempts = allocate_each(&relays(
            vec![coturn.url("udp"), coturn.url("tcp")],
            PASSWORD,
        ))
        .await;
        let (quickest, reachable) = summarize_turn_test(&attempts);
        assert!(
            attempts.iter().all(|a| a.allocated),
            "{attempts:?}\n{}",
            coturn.log()
        );
        assert!(quickest.is_some());
        assert_eq!(
            reachable,
            vec![TurnTestTransport::Udp, TurnTestTransport::Tcp]
        );
        let text = report(&attempts);
        assert!(
            !text.contains(PASSWORD) && !text.contains("127.0.0.1"),
            "{text}"
        );
    }

    /// Control: the same server with the wrong password allocates nothing.
    #[ignore = "needs coturn (turnserver) on PATH"]
    #[tokio::test(flavor = "multi_thread")]
    async fn a_wrong_password_reaches_no_transport() {
        let coturn = Coturn::start();
        let attempts = allocate_each(&relays(vec![coturn.url("udp")], "not-the-password")).await;
        assert_eq!(summarize_turn_test(&attempts), (None, vec![]));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_dead_relay_and_an_unreadable_url_are_reported_unreached_by_position() {
        let attempts = allocate_each(&relays(vec![dead_turn_url(), "nonsense".into()], "pw")).await;
        assert_eq!(attempts.len(), 2);
        assert_eq!(
            (
                attempts[0].url_index,
                attempts[0].transport,
                attempts[0].allocated
            ),
            (0, Some(TurnTestTransport::Udp), false)
        );
        assert_eq!((attempts[1].url_index, attempts[1].transport), (1, None));
        assert_eq!(summarize_turn_test(&attempts), (None, vec![]));
    }
}
