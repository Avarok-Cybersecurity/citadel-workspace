//! Opening a datagram pair on a peer connection that runs over the server relay: the seats stand
//! in for what the workspace server grants (`PairIo`), from a `SeatSource`, under a server path
//! policy the test may change between seats.

use citadel_sdk::citadel_negotiation::{CapabilityBits, Hello, SettingId};
use citadel_sdk::datagram_pair::{take, PairGrant, PairHandle, PairIo};
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;
use futures::future::BoxFuture;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const TIMINGS: WebTransportTimings = WebTransportTimings {
    keep_alive: Duration::from_secs(1),
    max_idle: Duration::from_secs(10),
};

/// Where side `side` of the pair negotiated with `nonce` sits, and the certificate it shows.
pub type SeatSource = Arc<dyn Fn(&str, u8) -> (String, WebTransportPathTrust) + Send + Sync>;

/// The path policy the server gave this client, read at every seat.
pub type PolicySource = Arc<Mutex<Option<PathPolicy>>>;

/// How each case runs: whether the opener is refused, and the seats' life.
#[derive(Clone, Copy)]
pub struct Case {
    pub refuse_opening: bool,
    /// Seconds from now the token expires, and must be renewed by.
    pub life: (u64, u64),
    /// How many channels each end must see cross (a renewal hands over a new one).
    pub channels: usize,
}

/// What the workspace server would grant: a seat from `source` for this pair and side.
pub struct Seats {
    source: SeatSource,
    side: u8,
    case: Case,
    policy: PolicySource,
    pub asked: Mutex<Vec<Option<String>>>,
}

impl PairIo for Seats {
    fn seat(
        &self,
        _: u64,
        nonce: String,
        relay: Option<String>,
    ) -> BoxFuture<'static, Option<PairGrant>> {
        self.asked.lock().unwrap().push(relay.clone());
        let refused = self.case.refuse_opening && relay.is_none();
        let (url, trust) = (self.source)(&nonce, self.side);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let life = self.case.life;
        Box::pin(async move {
            (!refused).then(|| PairGrant {
                relay_id: "turn1".into(),
                seat: PairSeat::new(&url, trust, TIMINGS).unwrap(),
                expires_at: now + life.0,
                renew_by: now + life.1,
            })
        })
    }

    fn server_policy(&self) -> Option<PathPolicy> {
        self.policy.lock().unwrap().clone()
    }
}

fn hello() -> Hello {
    let pair = (SettingId::DATAGRAM_PAIR, CapabilityBits::IN_BAND);
    Hello::new(*citadel_proto::constants::PROTOCOL_VERSION, vec![pair])
}

fn client() -> NativeClientConfig {
    NativeClientConfig::new(Arc::new(
        citadel_wire::quic::insecure::rustls_client_config(),
    ))
}

/// A pair being driven on one connection; its channels arrive on `restored`.
pub struct OpenPair {
    pub handle: PairHandle,
    pub restored: RestoredUdpChannels<StackedRatchet>,
    pub seats: Arc<Seats>,
    /// The Loser asks (`want`), so the Leader's answer is what opens the pair.
    pub loser: bool,
}

/// Starts driving the pair on `conn`, a connection over the server relay.
pub fn open_pair(
    conn: &mut PeerConnectSuccess<StackedRatchet>,
    source: SeatSource,
    case: Case,
    policy: PolicySource,
) -> OpenPair {
    assert_eq!(
        conn.channel.p2p_path_cell().status().path,
        P2pPath::ServerRelay
    );
    let (local, peer) = (conn.channel.get_session_cid(), conn.channel.get_peer_cid());
    let lane = conn.channel.open_negotiation(hello()).unwrap();
    let restored = conn.channel.take_restored_udp().expect("restored channels");
    let seats = Arc::new(Seats {
        source,
        side: u8::from(local > peer),
        case,
        policy,
        asked: Mutex::new(Vec::new()),
    });
    let node = conn.remote.remote().clone();
    let handle = take(lane, node, (local, peer), seats.clone(), client()).unwrap();
    OpenPair {
        handle,
        restored,
        seats,
        loser: local > peer,
    }
}
