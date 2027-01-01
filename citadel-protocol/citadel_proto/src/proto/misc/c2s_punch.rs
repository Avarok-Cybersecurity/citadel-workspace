//! The client-server hole punch: the pre-connect's, and one after each heal (`c2s_rearm`).
//!
//! Every punch of a session is coordinated over one endpoint, opened by the pre-connect and kept
//! for the session's life, as a peer link's is for its own. An endpoint numbers its
//! subscriptions from one, and a frame says only which number it is for. An endpoint per punch
//! therefore gave the next punch's subscriptions the last one's numbers, and what the last punch
//! still had to say, sent again over the healed link, was read as the next one's. A closing
//! control stream's frame was taken for the peer's first word, and the punch refused the peer as
//! one from before 0.11; the `Halt` a coordination mutex sends 200 ms after it is dropped ended
//! the next punch's mutex. Either way the channel stayed on the stream until the next heal. On
//! one endpoint a late frame names a subscription that is gone, and nothing else reads it; and a
//! peer that begins first is heard, its opening kept until this end's punch asks for it.
//!
//! A heal may come while the last one's punch still runs: its own punch waits its turn. The
//! coordination rides the journalled stream, so the running punch goes on over the healed link,
//! and the two ends' punches pair in the order they were begun. Run at once, the two could end in
//! one order here and the other there, and each end would send to a socket its peer had already
//! left. None is skipped, since the peer's half of it would then pair with nothing.

use super::platform_ops::PlatformOps;
use super::udp_internal_interface::UdpSplittableTypes;
use crate::macros::ContextRequirements;
use crate::proto::outbound_sender::OutboundPrimaryStreamSender;
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::peer::coordination::COORDINATION_WIRE;
use crate::proto::peer::hole_punch_compat_sink_stream::{
    CompatStreamKey, ReliableOrderedCompatStream,
};
use crate::proto::session::{CitadelSession, WeakSession};
use crate::proto::state_container::StateContainerInner;
use citadel_crypt::endpoint_crypto_container::PeerSessionCrypto;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::egress_use::for_use;
use citadel_io::tokio::sync::Mutex;
use citadel_types::crypto::SecurityLevel;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::RelativeNodeType;
use std::sync::{Arc, OnceLock};

/// What a session keeps to punch again.
#[derive(Clone)]
pub(crate) struct C2sPunch<R: Ratchet> {
    endpoint: NetworkEndpoint,
    /// The ratchet both ends punched with in the pre-connect: every punch seals its datagrams
    /// with it.
    ratchet: R,
    /// Seals the coordination once the session has its crypto state (`CompatStreamKey::C2s`).
    live: Arc<OnceLock<PeerSessionCrypto<R>>>,
    /// Held by the punch that is running.
    turn: Arc<Mutex<()>>,
}

/// The pre-connect's punch, with its frames already routed to it.
pub(crate) struct FirstPunch<R: Ratchet> {
    stream: ReliableOrderedCompatStream<R>,
    ratchet: R,
    live: Arc<OnceLock<PeerSessionCrypto<R>>>,
}

impl<R: Ratchet> FirstPunch<R> {
    pub(crate) fn new(
        to_primary_stream: OutboundPrimaryStreamSender,
        state_container: &mut StateContainerInner<R>,
        ratchet: R,
        security_level: SecurityLevel,
    ) -> Self {
        let live = Arc::default();
        let key = CompatStreamKey::C2s {
            first: ratchet.clone(),
            live: Arc::clone(&live),
        };
        let stream = ReliableOrderedCompatStream::new(
            to_primary_stream,
            state_container,
            C2S_IDENTITY_CID,
            key,
            security_level,
        );
        Self {
            stream,
            ratchet,
            live,
        }
    }

    /// Punches, keeping the session what it needs to punch again, and gives `then` what it found.
    /// On a task of its own: a session signs in while it punches, so its stream can be lost and
    /// healed meanwhile, and what ran within that stream's reader would end with it. The peer's
    /// half goes on over the healed link.
    pub(crate) fn start<T: PlatformOps>(
        self,
        session: &CitadelSession<R, T>,
        then: impl FnOnce(&CitadelSession<R, T>, Option<UdpSplittableTypes>)
            + ContextRequirements
            + 'static,
    ) {
        let (weak, is_server) = (session.as_weak(), session.is_server);
        spawn!(async move {
            let punched = self.run(&weak, is_server).await;
            if let Some(session) = CitadelSession::upgrade_weak(&weak) {
                then(&session, punched);
            }
        });
    }

    async fn run<T: PlatformOps>(
        self,
        weak: &WeakSession<R, T>,
        is_server: bool,
    ) -> Option<UdpSplittableTypes> {
        let node_type = match is_server {
            true => RelativeNodeType::Receiver,
            false => RelativeNodeType::Initiator,
        };
        let endpoint = T::c2s_punch_endpoint(self.stream, node_type, COORDINATION_WIRE).await?;
        let punch = C2sPunch {
            endpoint,
            ratchet: self.ratchet,
            live: self.live,
            turn: Arc::default(),
        };
        *inner_mut!(CitadelSession::upgrade_weak(weak)?.c2s_punch) = Some(punch.clone());
        punched(weak, punch).await
    }
}

/// A fresh punch over the healed stream: each end runs it at its own adopt, and the coordination
/// over the stream meets them.
pub(crate) async fn again<R: Ratchet, T: PlatformOps>(
    weak: &WeakSession<R, T>,
) -> Option<UdpSplittableTypes> {
    let punch = {
        let session = CitadelSession::upgrade_weak(weak)?;
        let punch = inner!(session.c2s_punch).clone()?;
        let crypto = inner_state!(session.state_container)
            .get_virtual_connection_crypto(C2S_IDENTITY_CID)?
            .clone();
        // Set by the first heal; a session has one crypto state for its life.
        let _ = punch.live.set(crypto);
        punch
    };
    let turn = Arc::clone(&punch.turn);
    let _turn = turn.lock().await;
    let punched = punched(weak, punch).await;
    if punched.is_none() {
        log::warn!(target: "citadel", "The C2S re-punch after a heal failed; staying on the stream");
    }
    punched
}

async fn punched<R: Ratchet, T: PlatformOps>(
    weak: &WeakSession<R, T>,
    punch: C2sPunch<R>,
) -> Option<UdpSplittableTypes> {
    let (server, stun_servers, ipv6_head_start) = {
        let session = CitadelSession::upgrade_weak(weak)?;
        let mode = session.session_manager.link_mode();
        (
            session.use_of_server(),
            session.stun_servers.clone(),
            crate::proto::link::ipv6_head_start(mode),
        )
    };
    let punching = T::c2s_hole_punch(
        punch.endpoint,
        punch.ratchet,
        SecurityLevel::Standard,
        C2S_IDENTITY_CID,
        stun_servers,
        ipv6_head_start,
    );
    for_use(server, punching).await
}
