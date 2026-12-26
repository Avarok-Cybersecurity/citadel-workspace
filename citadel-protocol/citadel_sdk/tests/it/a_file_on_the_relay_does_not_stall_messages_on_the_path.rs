//! A native node sends a browser files, which keep to the server relay, while both send messages
//! over their WebRTC path: a large file, then a small one of the same name. Every message arrives,
//! once and in order, in both directions, during the files and after them.
//!
//! The Playwright spec "files go both ways between an installed agent and one inside the page"
//! stopped there: after the installed agent's 3 MB file, nothing it sent the page was
//! acknowledged, and its second file never started.
//!
//! Node 0 stands in for the browser (WebRTC only, Legacy links); node 1 for the installed agent.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", feature = "filesystem", unix))]
mod tests {
    use crate::relay_pair::pair::*;
    use citadel_io::tokio;
    use citadel_sdk::prefabs::client::peer_connection::FileTransferHandleRx;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{localhost_link_policy, server_info, wait_for_peers};
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    /// Large enough that the transfers last long enough to count arrivals in: 3 MB, the size the
    /// Playwright spec sent, crossed localhost in ~33 ms, about five messages.
    const BIG: usize = 32 * 1024 * 1024 + 7;
    const SMALL: usize = 40_001;
    /// Bounds a hang; nothing here asserts a latency.
    const STEP: Duration = Duration::from_secs(60);
    /// How often the transfers look whether messages are flowing before they start.
    const LOOK: Duration = Duration::from_millis(5);

    fn managed() -> LinkManagerMode {
        let clock = Arc::new(RuntimeClock::new());
        LinkManagerMode::Managed(ManagedLinks::new(clock, localhost_link_policy()).unwrap())
    }

    fn same_name(dir: &std::path::Path, which: &str, bytes: usize) -> std::path::PathBuf {
        let path = dir.join(which).join("plans.bin");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, vec![0x5A; bytes]).unwrap();
        path
    }

    async fn files(remote: &PeerRemote<StackedRatchet>, offers: Option<FileTransferHandleRx>) {
        if let Some(mut offers) = offers {
            for which in ["big", "small"] {
                let offer = tokio::time::timeout(STEP, offers.recv()).await;
                let offer = offer.unwrap_or_else(|_| panic!("the {which} file was never offered"));
                let mut offer = offer.unwrap();
                let received = tokio::time::timeout(STEP, offer.receive_file()).await;
                received
                    .unwrap_or_else(|_| panic!("the {which} file hung"))
                    .unwrap();
            }
        } else {
            let dir = std::env::temp_dir().join(format!("relay-files-{}", uuid::Uuid::new_v4()));
            for (which, bytes) in [("big", BIG), ("small", SMALL)] {
                let path = same_name(&dir, which, bytes);
                let sent = remote.send_file_with_custom_opts(path, 0, TransferType::FileTransfer);
                let sent = tokio::time::timeout(STEP, sent).await;
                sent.unwrap_or_else(|_| panic!("the {which} file hung"))
                    .unwrap();
            }
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_file_on_the_relay_does_not_stall_messages_on_the_path() {
        files_beside_messages(Duration::from_millis(5)).await
    }

    /// The same with a message every millisecond each way, so a rekey is in flight on the peer
    /// connection, in either role, for nearly all of each transfer: in CI the page was mid-rekey,
    /// as the loser, when everything from its peer stopped.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_file_on_the_relay_does_not_stall_messages_while_rekeys_run() {
        files_beside_messages(Duration::from_millis(1)).await
    }

    async fn files_beside_messages(every: Duration) {
        let peer: Peer = Arc::new(move |me, mut conn: PeerConnectSuccess<StackedRatchet>| {
            Box::pin(async move {
                let cell = conn.channel.p2p_path_cell();
                let direct = tokio::time::timeout(STEP, cell.ensure_direct()).await;
                assert_eq!(direct.unwrap().unwrap(), P2pPath::Direct);
                wait_for_peers().await;
                let offers = (me == 0).then(|| conn.get_incoming_file_transfer_handle().unwrap());
                let remote = conn.remote.clone();
                let (mut tx, mut rx) = conn.channel.split();
                let done = AtomicBool::new(false);
                let seen = AtomicU32::new(0);
                let sending = async {
                    let mut seq = 0;
                    while !done.load(Ordering::SeqCst) {
                        tx.send(data(seq)).await.unwrap();
                        seq += 1;
                        tokio::time::sleep(every).await;
                    }
                    tx.send(end(seq)).await.unwrap();
                };
                // A stall is the receiver getting nothing while the files are in flight. Counted
                // from when messages are flowing, so the measure does not depend on how many a
                // loaded runner manages to send (run 51421240015 sent 67 in its window).
                let transfers = async {
                    let flowing = async {
                        while seen.load(Ordering::SeqCst) == 0 {
                            tokio::time::sleep(LOOK).await;
                        }
                    };
                    let flowing = tokio::time::timeout(STEP, flowing).await;
                    flowing.unwrap_or_else(|_| panic!("peer {me}: no message arrived at all"));
                    let before = seen.load(Ordering::SeqCst);
                    let started = std::time::Instant::now();
                    files(&remote, offers).await;
                    let during = seen.load(Ordering::SeqCst) - before;
                    let took = started.elapsed();
                    println!(
                        "peer {me}: {during} messages arrived during the transfers ({took:?})"
                    );
                    assert!(
                        during > 0,
                        "peer {me}: no message arrived during the transfers ({took:?})"
                    );
                    wait_for_peers().await;
                    // Messages go on after the files, as the agents' did.
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    done.store(true, Ordering::SeqCst);
                };
                let receiving = async {
                    let received = receive_in_order_counted(&mut rx, me, &seen);
                    let received = tokio::time::timeout(STEP * 2, received);
                    received
                        .await
                        .unwrap_or_else(|_| panic!("peer {me}: messages stalled"))
                };
                let (_, _, received) = tokio::join!(sending, transfers, receiving);
                println!("peer {me}: {received} messages in all");
                wait_for_peers().await;
                drop((tx, rx));
            })
        });
        let configure = |me: usize, builder: &mut DefaultNodeBuilder| {
            let _ = match me {
                0 => builder
                    .with_link_manager(LinkManagerMode::Legacy)
                    .with_direct_transports(DirectTransports::WEBRTC),
                _ => builder
                    .with_link_manager(managed())
                    .with_direct_transports(DirectTransports::ALL),
            };
        };
        let server = server_info::<StackedRatchet>();
        run_pair_built(
            server,
            None,
            UdpMode::Disabled,
            peer,
            Arc::new(|_, _| {}),
            configure,
        )
        .await
    }
}
