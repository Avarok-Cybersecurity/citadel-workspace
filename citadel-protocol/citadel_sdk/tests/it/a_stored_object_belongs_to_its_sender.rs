//! An object stored, pulled or deleted is always the account's that sent the request, whatever
//! account the request names: on a server, and on a peer that keeps objects for others.
//!
//! One account stores an object. Another, over its own real connection, then asks to store, pull
//! and delete at the same path in the first one's name, in each way `test_hooks::claim` can. The
//! first account's object is untouched, no offer appears to come from it, and the second one's
//! honest requests then reach its own object.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", feature = "filesystem"))]
mod tests {
    use crate::common::{NodeState, ReconnectionTestKernel};
    use crate::host_sql_server::StorageServerKernel;
    use crate::object_requests::*;
    use crate::sqlite_host::SqliteHost;
    use citadel_io::tokio;
    use citadel_sdk::prefabs::client::peer_connection::{
        FileTransferHandleRx, PeerConnectionKernel,
    };
    use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{server_info, server_test_node, wait_for_peers, TestBarrier};
    use futures::stream::FuturesUnordered;
    use futures::TryStreamExt;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use uuid::Uuid;

    const PASSWORD: &str = "password123";

    async fn sign_in(
        remote: &NodeRemote<StackedRatchet>,
        server: std::net::SocketAddr,
        name: &str,
    ) -> Result<CitadelClientServerConnection<StackedRatchet>, NetworkError> {
        let accept = CertVerification::SelfSignedAccepted;
        let _registered = remote
            .register_with_defaults(server, name, name, PASSWORD, accept)
            .await?;
        let auth = AuthenticationRequest::credentialed(name, PASSWORD);
        remote.connect_with_defaults(auth, accept).await
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn an_object_on_the_server_is_its_senders() {
        citadel_logging::setup_log();
        let host = SqliteHost::handle();
        let (server, addr) = server_test_node(StorageServerKernel::default(), |builder| {
            let _ = builder.with_backend(BackendType::HostSql(host));
        });
        let kernel = ReconnectionTestKernel::new(
            Arc::new(NodeState::default()),
            move |remote: NodeRemote<StackedRatchet>, _| async move {
                let first = sign_in(&remote, addr, "first").await?;
                let second = sign_in(&remote, addr, "second").await?;
                within("the first store", store(&first.remote, object(1))).await?;

                ask_as(&second.remote, second.cid, first.cid).await;
                let kept = within("the first account's read", read(&first.remote)).await?;
                assert!(
                    kept == object(1),
                    "another account's object is in its place"
                );

                within("the second store", store(&second.remote, object(3))).await?;
                let own = within("the second account's read", read(&second.remote)).await?;
                assert!(
                    own == object(3),
                    "the second account's object is not its own"
                );
                within("the second delete", delete(&second.remote)).await?;
                let kept = within("the first account's last read", read(&first.remote)).await?;
                assert!(
                    kept == object(1),
                    "a delete reached another account's object"
                );
                remote.shutdown().await
            },
        );
        let client = client_builder().build(kernel).unwrap();
        tokio::select! {
            res = client => { let _ = res.expect("the client failed"); }
            res = server => panic!("the server ended first: {:?}", res.map(|_| ())),
        }
    }

    /// Accepts every transfer on a link, counting those its peer offers.
    fn take_offers(mut transfers: FileTransferHandleRx, offers: Arc<AtomicUsize>) {
        drop(tokio::task::spawn(async move {
            while let Some(mut transfer) = transfers.recv().await {
                if transfer.orientation
                    == (ObjectTransferOrientation::Receiver {
                        is_revfs_pull: false,
                    })
                {
                    let _ = offers.fetch_add(1, Ordering::SeqCst);
                }
                drop(tokio::task::spawn(async move {
                    transfer.exhaust_stream().await
                }));
            }
        }));
    }

    const HOLDER: usize = 0;
    const FIRST: usize = 1;

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn an_object_a_peer_keeps_is_its_senders() {
        citadel_logging::setup_log();
        TestBarrier::setup(3);
        let (server, addr) = server_info::<StackedRatchet>();
        let uuids = [Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4()];
        let (first_cid, _) = tokio::sync::watch::channel(0u64);
        let first_cid = Arc::new(first_cid);
        let kernels = FuturesUnordered::new();
        for me in 0..uuids.len() {
            let peers = if me == HOLDER {
                &uuids[1..]
            } else {
                &uuids[..1]
            };
            let setup =
                peers
                    .iter()
                    .fold(PeerConnectionSetupAggregator::default(), |setup, peer| {
                        setup
                            .with_peer_custom(*peer)
                            .ensure_registered()
                            .with_udp_mode(UdpMode::Disabled)
                            .add()
                    });
            let peers = peers.len();
            let settings = DefaultServerConnectionSettingsBuilder::transient_with_id(
                addr,
                uuids[me],
                CertVerification::SelfSignedAccepted,
            )
            .with_udp_mode(UdpMode::Disabled)
            .build()
            .unwrap();
            let first_cid = first_cid.clone();
            let kernel =
                PeerConnectionKernel::new(settings, setup, move |mut results, remote| async move {
                    let mut links = Vec::new();
                    let mut offers = Vec::new();
                    for _ in 0..peers {
                        let mut link = results.recv().await.expect("no connection")?;
                        let peer = link.channel.get_peer_cid();
                        let counted = Arc::new(AtomicUsize::new(0));
                        take_offers(link.get_incoming_file_transfer_handle()?, counted.clone());
                        offers.push((peer, counted));
                        links.push(link);
                    }
                    let link = &links[0];
                    let cid = link.channel.get_session_cid();
                    if me == FIRST {
                        let _ = first_cid.send_replace(cid);
                        within("the first store", store(&link.remote, object(1))).await?;
                    }
                    wait_for_peers().await;
                    if me > FIRST {
                        let first = *first_cid.borrow();
                        ask_as(&link.remote, cid, first).await;
                        within("the second store", store(&link.remote, object(3))).await?;
                        let own = within("the second peer's read", read(&link.remote)).await?;
                        assert!(own == object(3), "the second peer's object is not its own");
                    }
                    wait_for_peers().await;
                    if me == FIRST {
                        let kept = within("the first peer's read", read(&link.remote)).await?;
                        assert!(kept == object(1), "another peer's object is in its place");
                    }
                    if me == HOLDER {
                        let first = *first_cid.borrow();
                        for (peer, offers) in offers {
                            let offered = offers.load(Ordering::SeqCst);
                            assert!(
                                peer != first || offered == 1,
                                "offers in the first peer's name: {offered}"
                            );
                        }
                    }
                    wait_for_peers().await;
                    remote.shutdown_kernel().await
                });
            let client = client_builder().build(kernel).unwrap();
            kernels.push(async move { client.await.map(|_| ()) });
        }
        let clients = async move { kernels.try_collect::<()>().await };
        tokio::select! {
            res = tokio::time::timeout(STEP_WITHIN * 6, clients) => {
                res.expect("the test timed out").expect("a client failed")
            }
            res = server => panic!("the server ended first: {:?}", res.map(|_| ())),
        }
    }
}
