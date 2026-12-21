#![cfg(not(target_family = "wasm"))]
//! A server that keeps ended pairs tells each side of a removed pair who ended it; one that keeps
//! none answers `None`, which a client reads as "unknown".

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::group::{Events, GroupTestKernel};
    use crate::common::pq::*;
    use citadel_io::tokio;
    use citadel_sdk::prefabs::server::empty::EmptyKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::server_test_node;
    use citadel_types::proto::{EndedBy, EndedPair, EndedPairRetention};
    use futures::StreamExt;
    use std::time::Duration;

    const WITHIN: Duration = Duration::from_secs(20);
    const UNANSWERED: Duration = Duration::from_secs(3);
    const RETENTION: EndedPairRetention = EndedPairRetention {
        max_age_ms: 86_400_000,
        max_per_account: 8,
    };

    async fn register(
        remote: &NodeRemote<StackedRatchet>,
        addr: std::net::SocketAddr,
        user: &str,
    ) -> Result<u64, NetworkError> {
        let registered = remote
            .register_with_defaults(
                addr,
                user,
                user,
                PASSWORD,
                CertVerification::SelfSignedAccepted,
            )
            .await?;
        Ok(registered.cid)
    }

    async fn ended_pairs(
        remote: &NodeRemote<StackedRatchet>,
        cid: u64,
    ) -> Result<Option<Vec<EndedPair>>, NetworkError> {
        let ask = PeerSignal::GetEndedPairs {
            session_cid: cid,
            ended: None,
        };
        let command = NodeRequest::PeerCommand(PeerCommand {
            session_cid: cid,
            command: ask,
        });
        let mut answers = remote.send_callback_subscription(command).await?;
        while let Some(answer) = tokio::time::timeout(WITHIN, answers.next())
            .await
            .expect("the question was not answered")
        {
            if let NodeResult::PeerEvent(PeerEvent {
                event: PeerSignal::GetEndedPairs { ended, .. },
                ..
            }) = answer.into_result()?
            {
                return Ok(ended);
            }
        }
        Err(NetworkError::msg("the answers ended unanswered"))
    }

    /// Two accounts on `remote` become contacts, and `asker` removes `asked`. Returns both CIDs.
    async fn paired_then_removed(
        remote: &NodeRemote<StackedRatchet>,
        addr: std::net::SocketAddr,
        (asker, asked): (&str, &str),
    ) -> Result<(u64, u64), NetworkError> {
        let asker_cid = register(remote, addr, asker).await?;
        let asked_cid = register(remote, addr, asked).await?;
        let conn = login(remote, asker, PASSWORD).await?;
        let request = conn.propose_target(conn.cid, asked.to_string()).await?;
        let waited = tokio::time::timeout(UNANSWERED, request.register_to_peer()).await;
        assert!(waited.is_err(), "nobody was there to answer: {waited:?}");
        conn.disconnect().await?;
        let conn = login(remote, asked, PASSWORD).await?;
        let back = conn.propose_target(conn.cid, asker.to_string()).await?;
        let status = tokio::time::timeout(WITHIN, back.register_to_peer())
            .await
            .expect("asking back was not answered")?;
        assert!(status.is_accepted(), "asking back was refused: {status:?}");
        conn.disconnect().await?;
        let conn = login(remote, asker, PASSWORD).await?;
        conn.find_target(conn.cid, asked_cid)
            .await?
            .deregister()
            .await?;
        conn.disconnect().await?;
        Ok((asker_cid, asked_cid))
    }

    async fn run(
        retention: Option<EndedPairRetention>,
        check: impl FnOnce(Option<Vec<EndedPair>>, Option<Vec<EndedPair>>, u64, u64)
            + Send
            + Sync
            + 'static,
    ) {
        citadel_logging::setup_log();
        let (server, addr) = server_test_node(EmptyKernel::<StackedRatchet>::default(), |b| {
            let _ = b.with_server_misc_settings(ServerMiscSettings {
                ended_pairs: retention,
                ..Default::default()
            });
        });
        let (asker, asked) = (username("remover"), username("removed"));
        let client = citadel_sdk::test_common::node_builder()
            .with_link_manager(LinkManagerMode::Legacy)
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
            .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
            .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
            .build(GroupTestKernel::new(
                move |remote: NodeRemote<StackedRatchet>, _events: Events| async move {
                    let (asker_cid, asked_cid) =
                        paired_then_removed(&remote, addr, (&asker, &asked)).await?;
                    let conn = login(&remote, &asker, PASSWORD).await?;
                    let of_asker = ended_pairs(&remote, conn.cid).await?;
                    conn.disconnect().await?;
                    let conn = login(&remote, &asked, PASSWORD).await?;
                    let of_asked = ended_pairs(&remote, conn.cid).await?;
                    conn.disconnect().await?;
                    check(of_asker, of_asked, asker_cid, asked_cid);
                    remote.shutdown().await
                },
            ))
            .unwrap();
        let outcome = tokio::select! {
            res = server => panic!("the server ended first: {:?}", res.err()),
            res = client => res,
        };
        let _ = outcome.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn each_side_is_told_who_ended_the_pair() {
        run(Some(RETENTION), |of_asker, of_asked, asker, asked| {
            let sides = |ended: Option<Vec<EndedPair>>| -> Vec<(u64, EndedBy)> {
                let ended = ended.expect("a server that keeps them answered none");
                ended.iter().map(|e| (e.peer_cid, e.ended_by)).collect()
            };
            assert_eq!(sides(of_asker), [(asked, EndedBy::ThisAccount)]);
            assert_eq!(sides(of_asked), [(asker, EndedBy::Peer)]);
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_server_that_keeps_none_says_so() {
        run(None, |of_asker, of_asked, _, _| {
            assert_eq!(of_asker, None);
            assert_eq!(of_asked, None);
        })
        .await;
    }
}
