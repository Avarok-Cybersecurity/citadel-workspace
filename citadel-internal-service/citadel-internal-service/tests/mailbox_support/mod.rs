//! A Citadel server hosting the mailbox service on each C2S session, and
//! clients that sign in to it: the pieces of the SDK-level mailbox proof.

use citadel_internal_service::kernel::multipath::{
    C2sServerPath, ChannelLink, HealthProbe, IoSleeper, RateLimitBackoff,
};
use citadel_internal_service_test_common as common;
mod client;
mod clock;
mod published;
use citadel_multipath::server::{
    MailboxLimits, NoDepositNotifier, Quota, Router, Service, SharedMailbox,
};
use citadel_multipath::{Cid, DeviceId, LinkHealth};
use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
pub use client::{run_client, ClientNode, Run, PASSWORD};
pub use clock::TestClock;
use futures::StreamExt;
pub use published::PublishedLists;
use std::sync::Arc;
use tokio::sync::{mpsc, oneshot};

mod sessions;
pub use sessions::Sessions;

pub type Svc = Service<SharedMailbox, Sessions, NoDepositNotifier, TestClock, PublishedLists>;

/// Test values: caps far above any test that does not reach for them.
pub const ROOMY: Quota = Quota {
    device_items: 1000,
    device_bytes: 1 << 20,
    total_items: 10_000,
    total_bytes: 1 << 24,
};

/// Test values: a day's TTL as the product uses, and `ROOMY` caps.
pub fn service() -> Arc<Svc> {
    service_on(TestClock::system(), ROOMY)
}

/// As [`service`], with the mailbox on `clock` and capped at `quota`.
pub fn service_on(clock: TestClock, quota: Quota) -> Arc<Svc> {
    Arc::new(Service {
        store: SharedMailbox::new(quota),
        router: Sessions::default(),
        notifier: NoDepositNotifier,
        verifier: PublishedLists::default(),
        clock,
        limits: MailboxLimits {
            max_ttl_ms: 86_400_000,
            max_key_bytes: 16_384,
            max_take: 64,
            quota,
        },
    })
}

/// The server: each C2S session's frames go to the service, and what the
/// service forwards to a device goes out on that device's session.
pub struct MailboxKernel(pub Arc<Svc>);

#[async_trait]
impl NetKernel<StackedRatchet> for MailboxKernel {
    fn load_remote(&mut self, remote: NodeRemote<StackedRatchet>) -> Result<(), NetworkError> {
        let _first = self.0.verifier.0.set(remote.account_manager().clone());
        Ok(())
    }
    async fn on_start(&self) -> Result<(), NetworkError> {
        Ok(())
    }
    async fn on_node_event_received(
        &self,
        event: NodeResult<StackedRatchet>,
    ) -> Result<(), NetworkError> {
        let success = match event {
            NodeResult::ConnectSuccess(success) => success,
            NodeResult::DevicesRevoked(revoked) => {
                for device in revoked.devices {
                    let dev = DeviceId {
                        cid: Cid(revoked.cid),
                        device,
                    };
                    self.0
                        .store
                        .revoke(dev)
                        .expect("the revoked device's box is dropped");
                }
                return Ok(());
            }
            _ => return Ok(()),
        };
        // Each signed-in device is its own session: the device the SDK admitted it as.
        let device = DeviceId {
            cid: Cid(success.session_cid),
            device: success.device,
        };
        let (mut tx, mut rx) = success.channel.split();
        let (out_tx, mut out_rx) = mpsc::unbounded_channel();
        let svc = self.0.clone();
        svc.router.0.lock().unwrap().insert(device, out_tx);
        tokio::spawn(async move {
            loop {
                let frame = tokio::select! {
                    msg = rx.next() => match msg {
                        Some(msg) => match svc.handle(device, msg.as_ref()).await {
                            Some(reply) => reply,
                            None => continue,
                        },
                        None => break,
                    },
                    Some(out) = out_rx.recv() => out,
                };
                if tx.send(frame).await.is_err() {
                    break;
                }
            }
            svc.router.0.lock().unwrap().remove(&device);
        });
        Ok(())
    }
    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        Ok(())
    }
}

pub struct Up;
impl HealthProbe for Up {
    fn health(&self) -> LinkHealth {
        LinkHealth::Up { rtt_ms: 0 }
    }
}

pub type Bytes = futures::stream::BoxStream<'static, Vec<u8>>;
pub type Link = ChannelLink<citadel_internal_service::kernel::AsyncSink<StackedRatchet>, Bytes, Up>;
pub type Path = C2sServerPath<Link, IoSleeper>;

/// Test values: nothing here is rate limited; a refusal would retry briefly, then surface.
const BACKOFF: RateLimitBackoff = RateLimitBackoff {
    first_ms: 10,
    max_ms: 40,
    attempts: 3,
};

/// A signed-in session, held open until `close` is sent, which signs it out. Killing `node`
/// instead is a crash: the client stops without a word, as a killed process does.
pub struct Session {
    pub path: Path,
    pub device: DeviceId,
    pub close: oneshot::Sender<()>,
    pub node: ClientNode,
}

/// Waits until the server no longer routes to `device`: its session ended.
pub async fn until_offline(svc: &Svc, device: DeviceId) {
    for _ in 0..200 {
        if !svc.router.online(device) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    panic!("the server never saw {device:?} leave");
}

/// A C2S channel as a `FrameLink`.
pub fn link_of(channel: PeerChannel<StackedRatchet>) -> Link {
    let (sink, stream) = channel.split();
    let bytes: Bytes = stream.map(|b| b.into_buffer().to_vec()).boxed();
    ChannelLink::new(Arc::new(tokio::sync::Mutex::new(sink)), bytes, Up)
}

/// A C2S channel as the messenger's server path.
pub fn path_of(channel: PeerChannel<StackedRatchet>) -> Path {
    C2sServerPath::new(link_of(channel), BACKOFF, IoSleeper)
}

pub async fn sign_in(addr: std::net::SocketAddr, run: &Run, user: &str, register: bool) -> Session {
    let settings = if register {
        DefaultServerConnectionSettingsBuilder::credentialed_registration(
            addr,
            user,
            user,
            PASSWORD,
            common::TEST_SERVER_CERTIFICATE,
        )
    } else {
        DefaultServerConnectionSettingsBuilder::credentialed_login(
            addr,
            user,
            PASSWORD,
            common::TEST_SERVER_CERTIFICATE,
        )
    };
    let settings = settings.disable_udp().build().expect("settings");
    let (hand_tx, hand_rx) = oneshot::channel();
    let (close, closed) = oneshot::channel::<()>();
    let kernel = SingleClientServerConnectionKernel::new(settings, move |mut conn| async move {
        let channel = conn.take_channel().expect("channel");
        let _ = hand_tx.send((conn.cid, conn.device, channel));
        let _ = closed.await;
        // Signs out: a link that only drops is held for a reattach (the C2S journal), so the
        // server would still route to the device.
        conn.disconnect().await?;
        conn.remote.shutdown_kernel().await
    });
    let node = run.client(kernel, user, None);
    let (cid, device, channel) = hand_rx.await.expect("connected");
    Session {
        path: path_of(channel),
        device: DeviceId {
            cid: Cid(cid),
            device,
        },
        close,
        node,
    }
}
