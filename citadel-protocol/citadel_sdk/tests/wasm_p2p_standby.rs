//! Two in-page clients on a direct WebRTC route keep a relayed one warm beside it, and when the
//! direct route is lost the connection moves onto the relayed one at once: its path goes from
//! Direct to Turn and never reads ServerRelay, and messages keep flowing both ways.
//!
//! The direct route's loss is the one thing a single headless Chrome cannot cause on the
//! network, so each client's WebRTC host is the production `PageRtcHost` behind [`CuttableHost`],
//! a test double at the I/O boundary (`RtcHost` is the port): it closes every channel of its
//! direct peer connections when told, as a dead network path would end them. Relay-only peer
//! connections pass straight through.
//!
//! Requires the `wasm_test_server` and a TURN server on 127.0.0.1:3478 (docker/wasm_p2p.yml), and
//! `nat-lab`, the build that claims the release the standby opens in (`WEBRTC_STANDBY_SINCE`).
#![cfg(all(target_family = "wasm", feature = "nat-lab"))]

use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use citadel_io::tokio::sync::{mpsc, Notify};
use citadel_sdk::prefabs::client::peer_connection::PeerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use futures::future::LocalBoxFuture;
use futures::{FutureExt, StreamExt};
use uuid::Uuid;
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

const WS_SERVER: &str = "127.0.0.1:25522";
/// The TURN server docker/wasm_p2p.yml runs beside the server. Test credentials.
const TURN_URL: &str = "turn:127.0.0.1:3478";
/// Test bound: a relay-only WebRTC attempt and its probe, on loopback, with margin for CI.
const BOUND: Duration = Duration::from_secs(60);
/// Test bound: the promotion is immediate, so the path must be Turn this soon after the cut.
const PROMPTLY: Duration = Duration::from_secs(10);

/// Cuts its direct peer connections when [`Self::cut`] is called.
struct CuttableHost {
    cut: Arc<Notify>,
    done: Arc<AtomicBool>,
}

impl CuttableHost {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            cut: Arc::new(Notify::new()),
            done: Arc::new(AtomicBool::new(false)),
        })
    }

    fn cut(&self) {
        self.done.store(true, Ordering::SeqCst);
        self.cut.notify_waiters();
    }
}

/// A host the client owns: its handle on the shared [`CuttableHost`].
struct Host(Arc<CuttableHost>);

impl RtcHost for Host {
    fn create_peer(&self, spec: RtcPeerSpec) -> std::io::Result<Box<dyn RtcPeer>> {
        let inner = PageRtcHost.create_peer(spec)?;
        Ok(Box::new(CuttablePeer {
            inner,
            host: self.0.clone(),
        }))
    }

    fn create_relay_only_peer(&self, spec: RtcPeerSpec) -> std::io::Result<Box<dyn RtcPeer>> {
        PageRtcHost.create_relay_only_peer(spec)
    }
}

struct CuttablePeer {
    inner: Box<dyn RtcPeer>,
    host: Arc<CuttableHost>,
}

impl RtcPeer for CuttablePeer {
    fn create_offer(&self) -> LocalBoxFuture<'_, std::io::Result<SessionDescription>> {
        self.inner.create_offer()
    }
    fn accept_offer(
        &self,
        offer: SessionDescription,
    ) -> LocalBoxFuture<'_, std::io::Result<SessionDescription>> {
        self.inner.accept_offer(offer)
    }
    fn apply_answer(&self, answer: SessionDescription) -> LocalBoxFuture<'_, std::io::Result<()>> {
        self.inner.apply_answer(answer)
    }
    fn route(&self) -> LocalBoxFuture<'_, std::io::Result<RtcRoute>> {
        self.inner.route()
    }
    fn open_channel(
        &self,
        kind: RtcChannelKind,
    ) -> LocalBoxFuture<'_, std::io::Result<RtcChannel>> {
        let host = self.host.clone();
        let done = self.host.done.clone();
        let opening = self.inner.open_channel(kind);
        async move {
            let RtcChannel { sender, mut events } = opening.await?;
            let (tx, rx) = mpsc::unbounded_channel();
            let closer = sender.clone();
            wasm_bindgen_futures::spawn_local(async move {
                let cut = host.cut.notified();
                futures::pin_mut!(cut);
                if host.done.load(Ordering::SeqCst) {
                    closer.close();
                    let _ = tx.send(RtcChannelEvent::Closed);
                    return;
                }
                loop {
                    futures::select! {
                        event = events.recv().fuse() => match event {
                            Some(event) => { let _ = tx.send(event); }
                            None => return,
                        },
                        _ = (&mut cut).fuse() => {
                            closer.close();
                            let _ = tx.send(RtcChannelEvent::Closed);
                            return;
                        }
                    }
                }
            });
            Ok(RtcChannel {
                sender: Rc::new(CutSender {
                    inner: sender,
                    done,
                }),
                events: rx,
            })
        }
        .boxed_local()
    }
}

/// Refuses to send once its connection was cut.
struct CutSender {
    inner: Rc<dyn RtcChannelSender>,
    done: Arc<AtomicBool>,
}

impl RtcChannelSender for CutSender {
    fn send(&self, bytes: &[u8]) -> std::io::Result<()> {
        if self.done.load(Ordering::SeqCst) {
            return Err(std::io::Error::other("the direct path was cut"));
        }
        self.inner.send(bytes)
    }
    fn poll_ready(&self, cx: &mut Context<'_>) -> Poll<()> {
        self.inner.poll_ready(cx)
    }
    fn backlog(&self) -> Option<(usize, usize)> {
        self.inner.backlog()
    }
    fn close(&self) {
        self.inner.close()
    }
}

fn turn() -> TurnRelayConfig {
    let server =
        TurnServerCredential::new(TURN_URL, "citadel", "standby-test", None).expect("a TURN url");
    TurnRelayConfig::new(vec![server], TurnPolicy::Fallback)
}

async fn within<T>(what: &str, bound: Duration, fut: impl std::future::Future<Output = T>) -> T {
    futures::select! {
        out = fut.fuse() => out,
        _ = citadel_io::time::sleep(bound).fuse() => panic!("{what}: not within {bound:?}"),
    }
}

/// Waits until the connection keeps a relayed standby beside its direct route.
async fn standby_kept(channel: &PeerChannel<StackedRatchet>) {
    within("a relayed standby kept", BOUND, async {
        let cell = channel.p2p_path_cell();
        while cell.warm_standby() != Some(P2pPath::Turn) {
            citadel_io::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
}

/// Follows the path after the cut: it must reach Turn without ever reading ServerRelay.
async fn moves_onto_the_standby(channel: &PeerChannel<StackedRatchet>) {
    let mut changes = channel.path_changes();
    within("the path moved onto the standby", PROMPTLY, async {
        loop {
            let path = changes.borrow_and_update().path;
            assert_ne!(
                path,
                P2pPath::ServerRelay,
                "the connection fell to the server relay"
            );
            if path == P2pPath::Turn {
                return;
            }
            changes.changed().await.expect("the connection is live");
        }
    })
    .await
}

fn client<K: NetKernel<StackedRatchet> + 'static>(
    host: &Arc<CuttableHost>,
    kernel: K,
) -> impl std::future::Future<Output = Result<K, NetworkError>> {
    let config = WasmClientConfig {
        use_tls: false,
        endpoint: None,
        pre_built_stream: None,
        rtc_host: Arc::new(Host(host.clone())),
        webtransport: None,
    };
    DefaultNodeBuilder::default()
        .with_link_manager(LinkManagerMode::Legacy)
        .with_stun_servers(citadel_sdk::test_common::BROWSER_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_node_type(NodeType::Peer)
        .with_client_config(config)
        .build(kernel)
        .expect("build client")
}

#[wasm_bindgen_test]
async fn a_lost_direct_route_moves_onto_the_relayed_standby_not_the_server_relay() {
    std::panic::set_hook(Box::new(|info| {
        web_sys::console::error_1(&format!("TEST PANIC: {info}").into());
    }));
    citadel_logging::setup_log_no_panic_hook();
    let (uuid_a, uuid_b) = (Uuid::new_v4(), Uuid::new_v4());
    let (host_a, host_b) = (CuttableHost::new(), CuttableHost::new());
    let settings = |uuid| {
        DefaultServerConnectionSettingsBuilder::transient_with_id(
            WS_SERVER,
            uuid,
            CertVerification::SelfSignedAccepted,
        )
        .with_udp_mode(UdpMode::Disabled)
        .build()
        .expect("settings")
    };
    let aggregate = |peer| {
        PeerConnectionSetupAggregator::default()
            .with_peer_custom(peer)
            .with_turn_config(turn())
            .ensure_registered()
            .add()
    };

    let cutter = host_a.clone();
    let kernel_a = PeerConnectionKernel::new(
        settings(uuid_a),
        aggregate(uuid_b),
        |mut connections, remote| async move {
            let conn = connections.recv().await.unwrap()?;
            assert_eq!(conn.channel.ensure_direct().await?, P2pPath::Direct);
            standby_kept(&conn.channel).await;
            web_sys::console::log_1(&"A: standby kept; cutting the direct path".into());
            cutter.cut();
            moves_onto_the_standby(&conn.channel).await;
            let (mut tx, mut rx) = conn.channel.split();
            tx.send(b"over the standby".to_vec()).await?;
            let echoed = within("B's answer", PROMPTLY, rx.next())
                .await
                .expect("answer");
            assert_eq!(echoed.as_ref(), b"answered over the standby");
            remote.shutdown_kernel().await
        },
    );
    let kernel_b = PeerConnectionKernel::new(
        settings(uuid_b),
        aggregate(uuid_a),
        |mut connections, remote| async move {
            let conn = connections.recv().await.unwrap()?;
            assert_eq!(conn.channel.ensure_direct().await?, P2pPath::Direct);
            standby_kept(&conn.channel).await;
            moves_onto_the_standby(&conn.channel).await;
            let (mut tx, mut rx) = conn.channel.split();
            let got = within("A's message", PROMPTLY, rx.next())
                .await
                .expect("message");
            assert_eq!(got.as_ref(), b"over the standby");
            tx.send(b"answered over the standby".to_vec()).await?;
            citadel_io::time::sleep(Duration::from_millis(1500)).await;
            remote.shutdown_kernel().await
        },
    );
    let (a, b) = futures::join!(client(&host_a, kernel_a), client(&host_b, kernel_b));
    let _ = a.expect("client A");
    let _ = b.expect("client B");
}
