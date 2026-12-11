//! Clients the test drives step by step: an account's devices and a peer, each a node of its own
//! whose remote and unsolicited events the test holds. Device ids and keys follow the SDK's
//! device suites: device 1 is the account's first device (`FIRST_DEVICE`), the phone is [2; 16].

pub mod messengers;

use crate::mailbox_support::{path_of, run_client, ClientNode, Path, PASSWORD};
use citadel_internal_service::kernel::multipath::{peer_path, PeerChannelPath, SystemClock};
use citadel_multipath::memory::key_of;
use citadel_multipath::{Cid, DeviceId};
use citadel_sdk::prelude::*;
use citadel_user::account_signing_key::AccountSigningKey;
use citadel_user::device_cert::{RevocationList, FIRST_DEVICE};
use citadel_user::device_roster::{device_key_digest, EnrolmentRequest};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, Mutex};

pub type Events = mpsc::UnboundedReceiver<NodeResult<StackedRatchet>>;
pub type Peer = PeerChannelPath<StackedRatchet, SystemClock>;

/// Test value: long enough for a localhost round trip under a loaded runner.
pub const DEADLINE: Duration = Duration::from_secs(30);
pub const PHONE: [u8; 16] = [2; 16];

/// What the SDK delivers to a kernel unasked, handed to the test.
struct Handover {
    remote: Option<NodeRemote<StackedRatchet>>,
    started: Mutex<Option<oneshot::Sender<NodeRemote<StackedRatchet>>>>,
    events: mpsc::UnboundedSender<NodeResult<StackedRatchet>>,
}

#[async_trait]
impl NetKernel<StackedRatchet> for Handover {
    fn load_remote(&mut self, remote: NodeRemote<StackedRatchet>) -> Result<(), NetworkError> {
        self.remote = Some(remote);
        Ok(())
    }
    async fn on_start(&self) -> Result<(), NetworkError> {
        let remote = self.remote.clone().expect("remote loaded before start");
        if let Some(started) = self.started.lock().await.take() {
            let _ = started.send(remote);
        }
        std::future::pending().await
    }
    async fn on_node_event_received(
        &self,
        event: NodeResult<StackedRatchet>,
    ) -> Result<(), NetworkError> {
        let _ = self.events.send(event);
        Ok(())
    }
    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        Ok(())
    }
}

pub struct Client {
    pub remote: NodeRemote<StackedRatchet>,
    pub events: Events,
    /// The node runs while its client is held.
    pub node: ClientNode,
}

pub async fn client(backend: BackendType) -> Client {
    let (started, remote) = oneshot::channel();
    let (events_tx, events) = mpsc::unbounded_channel();
    let kernel = Handover {
        remote: None,
        started: Mutex::new(Some(started)),
        events: events_tx,
    };
    let node = run_client(kernel, backend, None);
    let remote = remote.await.expect("the client started");
    Client {
        remote,
        events,
        node,
    }
}

/// One signed-in device: its session, its server path, and the device it is to the mailbox.
pub struct Signed {
    pub conn: CitadelClientServerConnection<StackedRatchet>,
    pub path: Path,
    pub device: DeviceId,
}

/// Takes the session's C2S channel as its server path and publishes the device's key.
pub async fn signed(mut conn: CitadelClientServerConnection<StackedRatchet>) -> Signed {
    let device = DeviceId {
        cid: Cid(conn.cid),
        device: conn.device,
    };
    let mut path = path_of(conn.take_channel().expect("the C2S channel"));
    path.publish(key_of(device))
        .await
        .expect("the device publishes its key");
    Signed { conn, path, device }
}

pub async fn register(client: &Client, addr: SocketAddr, user: &str) {
    let registered = client
        .remote
        .register_with_defaults(
            addr,
            user,
            user,
            PASSWORD,
            CertVerification::SelfSignedAccepted,
        )
        .await;
    registered.expect("registered");
}

pub async fn with_password(client: &Client, user: &str) -> Signed {
    let auth = AuthenticationRequest::credentialed(user.to_string(), PASSWORD);
    let conn = client
        .remote
        .connect_with_defaults(auth, CertVerification::SelfSignedAccepted)
        .await
        .expect("signed in with the password");
    signed(conn).await
}

pub async fn as_device(client: &Client, user: &str, device: DeviceSignIn) -> Signed {
    let auth = AuthenticationRequest::sign_in(user.to_string(), SignInFactors::device(device));
    let conn = client
        .remote
        .connect_with_defaults(auth, CertVerification::SelfSignedAccepted)
        .await
        .expect("signed in as the enrolled device");
    signed(conn).await
}

fn phone_key() -> AccountSigningKey {
    AccountSigningKey::from_seed([2; 32])
}

/// The account's identity root in this test.
fn identity() -> AccountSigningKey {
    AccountSigningKey::from_seed([200; 32])
}

/// The first device grants the phone an enrolment, and the phone enrols with it.
pub async fn enrol_phone(
    laptop: &Signed,
    phone: &Client,
    addr: SocketAddr,
    user: &str,
) -> DeviceSignIn {
    let request = EnrolmentRequest {
        device_id: PHONE,
        device_key_digest: device_key_digest(&phone_key().public_key()),
        label: "phone".to_string(),
    };
    let issuer = (FIRST_DEVICE, "laptop".to_string());
    let grant = laptop
        .conn
        .issue_device_enrolment(request, issuer)
        .await
        .expect("the first device grants the phone");
    let enrolment = DeviceEnrolment {
        username: user.to_string(),
        grant,
        device_id: PHONE,
        device_key: phone_key(),
    };
    let enrolled = phone
        .remote
        .enrol_device(
            addr,
            enrolment,
            default_session_security_settings(),
            None,
            CertVerification::SelfSignedAccepted,
        )
        .await
        .expect("the phone enrols");
    enrolled.device
}

/// `by` publishes a revocation of the phone; returns the devices it removed.
pub async fn revoke_phone(by: &CitadelClientServerConnection<StackedRatchet>) -> Vec<[u8; 16]> {
    let list = RevocationList::issue(&identity(), 1, vec![PHONE]).expect("a revocation list");
    by.publish_revocations(identity().public_key(), list)
        .await
        .expect("the revocation is published")
}

/// A P2P channel as the messenger's direct path to `device`.
pub fn peer_of(channel: PeerChannel<StackedRatchet>, device: DeviceId) -> Peer {
    let status = channel.path_changes();
    let (sink, recv) = channel.split();
    peer_path(
        Arc::new(Mutex::new(sink)),
        recv,
        status,
        SystemClock,
        device,
    )
}

/// The next event on `events` that `pick` selects, within the deadline.
pub async fn next_where<T>(
    events: &mut Events,
    what: &str,
    mut pick: impl FnMut(NodeResult<StackedRatchet>) -> Option<T>,
) -> T {
    let wait = async {
        while let Some(event) = events.recv().await {
            if let Some(found) = pick(event) {
                return found;
            }
        }
        panic!("the event stream ended before {what}");
    };
    tokio::time::timeout(DEADLINE, wait)
        .await
        .unwrap_or_else(|_| panic!("{what} within the deadline"))
}
