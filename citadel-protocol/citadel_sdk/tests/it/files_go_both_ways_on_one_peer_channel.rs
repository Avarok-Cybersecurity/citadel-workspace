//! Files go both ways, one after another, over one peer connection, and a later file may share
//! an earlier one's name: a large file one way, then a small one of the same name back, then the
//! same small one again the first way. After each, a message goes each way over the channel.
//!
//! The Playwright spec "files go both ways between an installed agent and one inside the page"
//! sent a 3 MB file and then a 40 KB file of the same name; the second never arrived.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", feature = "filesystem"))]
mod tests {
    use citadel_io::tokio;
    use citadel_sdk::prefabs::client::peer_connection::{
        FileTransferHandleRx, PeerConnectionKernel,
    };
    use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{server_info, wait_for_peers, TestBarrier};
    use futures::stream::FuturesUnordered;
    use futures::{StreamExt, TryStreamExt};
    use std::path::PathBuf;
    use std::time::Duration;
    use uuid::Uuid;

    const BIG: usize = 3 * 1024 * 1024;
    const SMALL: usize = 40 * 1024;
    const ROUNDS: usize = 3;
    /// A hang guard: each step completes in well under a second on localhost.
    const STEP_WITHIN: Duration = Duration::from_secs(30);

    async fn receive_one(offers: &mut FileTransferHandleRx) -> Result<(), NetworkError> {
        let mut offer = offers.recv().await.expect("the offer stream ended");
        offer.accept()?;
        while let Some(status) = offer.next().await {
            match status {
                ObjectTransferStatus::ReceptionComplete => return Ok(()),
                ObjectTransferStatus::Fail(err) => return Err(NetworkError::msg(err)),
                ObjectTransferStatus::Failed(err) => {
                    return Err(NetworkError::msg(format!("{err:?}")))
                }
                _ => {}
            }
        }
        Err(NetworkError::msg("the transfer ended incomplete"))
    }

    async fn within<T>(
        what: String,
        step: impl std::future::Future<Output = Result<T, NetworkError>>,
    ) -> Result<T, NetworkError> {
        tokio::time::timeout(STEP_WITHIN, step)
            .await
            .map_err(|_| NetworkError::msg(format!("{what} hung")))?
    }

    fn file(dir: &std::path::Path, side: &str, bytes: usize) -> PathBuf {
        let path = dir.join(side).join("same-name.bin");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, vec![0xA5; bytes]).unwrap();
        path
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn files_go_both_ways_one_after_another_on_one_peer_channel() {
        citadel_logging::setup_log();
        TestBarrier::setup(2);
        let dir = std::env::temp_dir().join(format!("both-ways-{}", Uuid::new_v4()));
        let big = file(&dir, "big", BIG);
        let smalls = [file(&dir, "small-0", SMALL), file(&dir, "small-1", SMALL)];
        let (server, server_addr) = server_info::<StackedRatchet>();
        let uuids = [Uuid::new_v4(), Uuid::new_v4()];
        let kernels = FuturesUnordered::new();
        for me in 0..2usize {
            let setup = PeerConnectionSetupAggregator::default()
                .with_peer_custom(uuids[1 - me])
                .ensure_registered()
                .with_udp_mode(UdpMode::Disabled)
                .add();
            let settings = DefaultServerConnectionSettingsBuilder::transient_with_id(
                server_addr,
                uuids[me],
                CertVerification::SelfSignedAccepted,
            )
            .with_udp_mode(UdpMode::Disabled)
            .build()
            .unwrap();
            let (big, small) = (big.clone(), smalls[me].clone());
            let kernel =
                PeerConnectionKernel::new(settings, setup, move |mut results, remote| async move {
                    let mut conn = results.recv().await.unwrap()?;
                    let mut offers = conn.get_incoming_file_transfer_handle()?;
                    let (mut tx, mut rx) = conn.channel.split();
                    for round in 0..ROUNDS {
                        // (sender, file) per step: big 0->1, small 1->0, small 0->1.
                        let steps = [(0, &big), (1, &small), (0, &small)];
                        for (step, (sender, path)) in steps.into_iter().enumerate() {
                            wait_for_peers().await;
                            let what = format!("node {me}, round {round}, step {step}");
                            if sender == me {
                                within(
                                    format!("{what}: sending"),
                                    conn.remote.send_file_with_custom_opts(
                                        path.clone(),
                                        0,
                                        TransferType::FileTransfer,
                                    ),
                                )
                                .await?;
                            } else {
                                within(format!("{what}: receiving"), receive_one(&mut offers))
                                    .await?;
                            }
                            wait_for_peers().await;
                            tx.send(what.clone().into_bytes()).await?;
                            within(format!("{what}: the peer's message"), async {
                                rx.next()
                                    .await
                                    .map(|_| ())
                                    .ok_or_else(|| NetworkError::msg("the channel ended"))
                            })
                            .await?;
                        }
                    }
                    wait_for_peers().await;
                    remote.shutdown_kernel().await
                });
            let client = citadel_sdk::test_common::node_builder()
                .with_link_manager(citadel_sdk::test_common::link_mode())
                .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
                .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
                .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
                .build(kernel)
                .unwrap();
            kernels.push(async move { client.await.map(|_| ()) });
        }
        let clients = Box::pin(async move { kernels.try_collect::<()>().await.map(|_| ()) });
        let result = tokio::time::timeout(
            STEP_WITHIN * 12,
            futures::future::try_select(server, clients),
        )
        .await;
        let _ = std::fs::remove_dir_all(&dir);
        match result.expect("test timed out") {
            Ok(_) => {}
            Err(futures::future::Either::Left((err, _))) => panic!("server: {err:?}"),
            Err(futures::future::Either::Right((err, _))) => panic!("clients: {err:?}"),
        }
    }
}
