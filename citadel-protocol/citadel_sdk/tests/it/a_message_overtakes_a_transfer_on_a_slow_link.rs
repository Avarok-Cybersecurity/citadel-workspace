//! A message sent while a file transfers arrives while the transfer is still under way.
//!
//! A session's writer takes a message before any queued file payload, but that order holds only
//! up to the writer. Past it every hop is first in, first out: the socket's send buffer, and on a
//! relayed connection the relay, whose writer hands what it receives straight to its socket (a
//! tenant's Durable Object cannot be made to wait), and the edge in front of a slow downlink. A
//! message therefore waits behind every byte of file already handed on, and the sender hands on
//! up to one and a half groups before the receiver has acknowledged them. With 3 MiB groups a
//! message sent during a 6.9 MB download arrived only once the download had finished.
//!
//! Here the receiver's link to the relaying server is slow, with an unbounded buffer in front of
//! it, as a relay edge has. A message sent mid-transfer must arrive within a bound, and before
//! the transfer completes.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use bytes::Bytes;
    use citadel_crypt::scramble::streaming_crypt_scrambler::BytesSource;
    use citadel_io::tokio;
    use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
    use citadel_io::tokio::net::{TcpListener, TcpStream};
    use citadel_io::tokio::sync::mpsc;
    use citadel_sdk::prefabs::client::peer_connection::{
        FileTransferHandleRx, PeerConnectionKernel,
    };
    use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{server_info, wait_for_peers, TestBarrier};
    use futures::stream::FuturesUnordered;
    use futures::{StreamExt, TryStreamExt};
    use std::net::SocketAddr;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};
    use uuid::Uuid;

    /// The receiver's downlink. Slow enough that the transfer lasts several seconds, so a message
    /// sent during it has file bytes queued ahead of it.
    const DOWNLINK_BYTES_PER_SEC: usize = 1024 * 1024;
    /// What the edge forwards at a time.
    const EDGE_SLICE_BYTES: usize = 16 * 1024;
    const FILE_BYTES: usize = 8 * 1024 * 1024;
    /// Long enough into the transfer that its groups are queued on the slow hop.
    const MESSAGE_AFTER: Duration = Duration::from_secs(2);
    /// The longest a message may wait behind the transfer. The file's groups bound what is ahead
    /// of it: 1.5 groups of 512 KiB is under a second on this link; 1.5 groups of 3 MiB is 4.5 s.
    const MESSAGE_WITHIN: Duration = Duration::from_millis(1500);
    /// A hang guard, not a latency assertion.
    const TRANSFER_WITHIN: Duration = Duration::from_secs(120);

    #[derive(Default)]
    struct Stamps {
        message_sent: Option<Instant>,
        message_arrived: Option<Instant>,
        transfer_complete: Option<Instant>,
    }

    /// A proxy to `upstream` whose server-to-client direction is a slow downlink behind an
    /// unbounded buffer: it reads the server as fast as the server writes, and forwards at
    /// [`DOWNLINK_BYTES_PER_SEC`]. The client-to-server direction is not slowed.
    async fn slow_downlink(upstream: SocketAddr) -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        drop(tokio::spawn(async move {
            while let Ok((client, _)) = listener.accept().await {
                let server = TcpStream::connect(upstream).await.unwrap();
                let (mut client_read, mut client_write) = client.into_split();
                let (mut server_read, mut server_write) = server.into_split();
                drop(tokio::spawn(async move {
                    let _ = tokio::io::copy(&mut client_read, &mut server_write).await;
                }));
                let (buffered, mut edge) = mpsc::unbounded_channel::<Bytes>();
                drop(tokio::spawn(async move {
                    let mut slice = vec![0u8; EDGE_SLICE_BYTES];
                    while let Ok(n @ 1..) = server_read.read(&mut slice).await {
                        if buffered.send(Bytes::copy_from_slice(&slice[..n])).is_err() {
                            return;
                        }
                    }
                }));
                drop(tokio::spawn(async move {
                    while let Some(bytes) = edge.recv().await {
                        if client_write.write_all(&bytes).await.is_err() {
                            return;
                        }
                        let secs = bytes.len() as f64 / DOWNLINK_BYTES_PER_SEC as f64;
                        tokio::time::sleep(Duration::from_secs_f64(secs)).await;
                    }
                }));
            }
        }));
        addr
    }

    async fn receive(
        mut offers: FileTransferHandleRx,
        mut rx: PeerChannelRecvHalf<StackedRatchet>,
        stamps: Arc<Mutex<Stamps>>,
    ) -> Result<(), NetworkError> {
        let reading = async {
            while rx.next().await.is_some() {
                stamps
                    .lock()
                    .unwrap()
                    .message_arrived
                    .get_or_insert(Instant::now());
            }
        };
        let receiving = async {
            let mut offer = offers.recv().await.expect("no offer arrived");
            offer.accept()?;
            while let Some(status) = offer.next().await {
                match status {
                    ObjectTransferStatus::ReceptionComplete => {
                        stamps.lock().unwrap().transfer_complete = Some(Instant::now());
                        return Ok(());
                    }
                    ObjectTransferStatus::Fail(err) => return Err(NetworkError::msg(err)),
                    ObjectTransferStatus::Failed(err) => {
                        return Err(NetworkError::msg(format!("{err:?}")))
                    }
                    _ => {}
                }
            }
            Err(NetworkError::msg("the transfer ended incomplete"))
        };
        tokio::select! {
            result = tokio::time::timeout(TRANSFER_WITHIN, receiving) => {
                result.expect("the transfer hung")
            }
            _ = reading => panic!("the channel ended during the transfer"),
        }
    }

    async fn send(
        remote: &PeerRemote<StackedRatchet>,
        mut tx: PeerChannelSendHalf<StackedRatchet>,
        stamps: Arc<Mutex<Stamps>>,
    ) -> Result<(), NetworkError> {
        let source = BytesSource {
            inner: Some(vec![0xAB; FILE_BYTES].into()),
        };
        // The group size is the SDK's to choose, as the agent leaves it.
        let sending = tokio::time::timeout(TRANSFER_WITHIN, remote.send_file(source));
        let messaging = async {
            tokio::time::sleep(MESSAGE_AFTER).await;
            stamps.lock().unwrap().message_sent = Some(Instant::now());
            tx.send(b"sent mid-transfer".to_vec()).await
        };
        let (sent, messaged) = tokio::join!(sending, messaging);
        messaged?;
        sent.expect("the transfer hung")
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_message_sent_mid_transfer_arrives_before_the_transfer_completes() {
        citadel_logging::setup_log();
        TestBarrier::setup(2);
        let stamps = Arc::new(Mutex::new(Stamps::default()));
        let (server, server_addr) = server_info::<StackedRatchet>();
        let receiver_addr = slow_downlink(server_addr).await;
        let uuids = [Uuid::new_v4(), Uuid::new_v4()];
        let kernels = FuturesUnordered::new();
        for me in 0..2 {
            let receiver = me == 0;
            let setup = PeerConnectionSetupAggregator::default()
                .with_peer_custom(uuids[1 - me])
                .ensure_registered()
                .with_udp_mode(UdpMode::Disabled)
                .add();
            let addr = if receiver { receiver_addr } else { server_addr };
            let settings = DefaultServerConnectionSettingsBuilder::transient_with_id(
                addr,
                uuids[me],
                CertVerification::SelfSignedAccepted,
            )
            .with_udp_mode(UdpMode::Disabled)
            .build()
            .unwrap();
            let stamps = stamps.clone();
            let kernel =
                PeerConnectionKernel::new(settings, setup, move |mut results, remote| async move {
                    let mut conn = results.recv().await.unwrap()?;
                    let offers = conn.get_incoming_file_transfer_handle()?;
                    let (tx, rx) = conn.channel.split();
                    wait_for_peers().await;
                    if receiver {
                        receive(offers, rx, stamps).await?;
                    } else {
                        send(&conn.remote, tx, stamps).await?;
                    }
                    wait_for_peers().await;
                    remote.shutdown_kernel().await
                });
            let client = citadel_sdk::test_common::node_builder()
                .with_link_manager(LinkManagerMode::Legacy)
                .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
                .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
                .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
                .build(kernel)
                .unwrap();
            kernels.push(async move { client.await.map(|_| ()) });
        }
        let clients = Box::pin(async move { kernels.try_collect::<()>().await.map(|_| ()) });
        let result = tokio::time::timeout(
            TRANSFER_WITHIN * 2,
            futures::future::try_select(server, clients),
        )
        .await;
        assert!(result.expect("test timed out").is_ok());

        let stamps = stamps.lock().unwrap();
        let sent = stamps.message_sent.expect("the message was never sent");
        let complete = stamps
            .transfer_complete
            .expect("the transfer never completed");
        let arrived = stamps.message_arrived.expect("the message never arrived");
        assert!(
            sent < complete,
            "the transfer was over before the message was sent"
        );
        let waited = arrived.duration_since(sent);
        eprintln!(
            "message waited {waited:?}; transfer completed {:?} after it was sent",
            complete.duration_since(sent)
        );
        assert!(
            arrived < complete,
            "the message arrived {:?} after the transfer completed",
            arrived.duration_since(complete)
        );
        assert!(
            waited <= MESSAGE_WITHIN,
            "the message waited {waited:?} behind the transfer"
        );
    }
}
