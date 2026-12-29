//! A client session's side of its IPv6 upgrade (`family_upgrade`): where its stream runs, what
//! its server advertised, its heals, its round trip, a probe of the candidate path, and the
//! migrate (reattach v3, make-before-break) that moves it. Started at connect for a managed
//! client that dialled its server's bare address and was told of other addresses; a session
//! reached through a WebSocket URL races what its host resolves to instead (`family_race`).
//!
//! The candidate is measured by a TCP handshake to it: one round trip, nothing the server must
//! answer above the socket, and no loss to tell beyond whether it answered. Every native server
//! answers it, a QUIC one included: a client reaches a QUIC server through its TCP listener,
//! which sends the first packet that redirects it (`native_connect::c2s_connect`,
//! `TcpToQuicUpgrade`). A candidate whose TCP opens but whose UDP is blocked fails the migrate
//! instead, which leaves the session where it was and holds.

use super::family_upgrade::{run_upgrade, Pending, UpgradePorts};
use super::path_dialer::C2sPathDialer;
use super::reattach::v3::migrate::client_migrates;
use super::swap::{hold_for, Hold};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::{CitadelSession, SessionState, WeakSession};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::egress_use::for_use;
use citadel_io::time::Instant;
use citadel_link::Measure;
use std::net::SocketAddr;
use std::time::Duration;

/// Starts `session`'s upgrade when it has one to run: a managed client, on its server's bare
/// address, whose server advertised other addresses.
pub(crate) fn start<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) {
    let Some(Hold::Client { links, .. }) = hold_for(session) else {
        return;
    };
    let bare = session
        .link
        .dial()
        .is_some_and(|dial| dial.endpoint.is_none());
    if !bare || session.server_listeners.get().is_empty() {
        return;
    }
    let policy = links.policy().family;
    let clock = links.clock().clone();
    let ports = SessionPorts {
        session: session.as_weak(),
    };
    spawn!(run_upgrade(ports, policy, clock));
}

struct SessionPorts<R: Ratchet, T: PlatformOps> {
    session: WeakSession<R, T>,
}

impl<R: Ratchet, T: PlatformOps> SessionPorts<R, T> {
    fn session(&self) -> Option<CitadelSession<R, T>> {
        CitadelSession::upgrade_weak(&self.session)
    }
}

impl<R: Ratchet, T: PlatformOps> UpgradePorts for SessionPorts<R, T> {
    fn alive(&self) -> bool {
        self.session()
            .is_some_and(|session| session.state.get() != SessionState::Disconnecting)
    }

    fn current(&self) -> Option<SocketAddr> {
        self.session()?.link.path().on()
    }

    fn advertised(&self) -> Vec<SocketAddr> {
        self.session()
            .map(|session| session.server_listeners.get())
            .unwrap_or_default()
    }

    fn heals(&self) -> u64 {
        self.session()
            .map_or(0, |session| session.link.path().heals())
    }

    fn round_trip(&self, timeout: Duration) -> Pending<Option<Duration>> {
        let session = self.session();
        Box::pin(async move { session?.round_trip(timeout).await })
    }

    fn probe(&self, addr: SocketAddr, timeout: Duration) -> Pending<Option<Measure>> {
        let server = self.session().and_then(|session| session.use_of_server());
        Box::pin(async move {
            let began = Instant::now();
            let connect = for_use(server, citadel_io::egress::connect(addr));
            match citadel_io::time::timeout(timeout, connect).await {
                Ok(Ok(_handshaken)) => Some(Measure {
                    rtt: began.elapsed(),
                    loss_permille: Some(0),
                }),
                Ok(Err(_)) | Err(_) => None,
            }
        })
    }

    fn migrate(&self, addr: SocketAddr) -> Pending<Result<(), String>> {
        let session = self.session();
        Box::pin(async move {
            let session = session.ok_or("the session ended")?;
            let dial = session.link.dial().ok_or("only a client's session moves")?;
            let dialer = C2sPathDialer::<T> {
                config: session.client_config.clone(),
                verification: dial.verification,
                addr,
                also: Vec::new(),
                endpoint: None,
                rebinder: session.session_manager.local_rebinder(),
                ipv6_head_start: super::ipv6_head_start(session.session_manager.link_mode()),
            };
            client_migrates(&session, &dialer)
                .await
                .map_err(|err| err.into_string())
        })
    }

    fn call_holds(&self) -> bool {
        self.session()
            .is_some_and(|session| inner_state!(session.state_container).a_call_holds_a_route())
    }
}
