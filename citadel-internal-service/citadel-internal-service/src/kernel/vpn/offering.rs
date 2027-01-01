//! An account's exit beside its own tunnel (docs/plans/vpn/07-exit.md §7.12): both run at once,
//! each peer's VPN datagrams with the one or the other. A peer the tunnel goes through is set
//! aside by the exit until the tunnel is through it no more; the tunnel is not opened through a
//! peer the exit serves. The exit itself is the SDK's [`ExitHost`].

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_sdk::prelude::VpnWant;
use citadel_sdk::vpn::citadel_vpn::{Standing, MAX_CONFIRMED};
use citadel_sdk::vpn::{ExitAdmitted, ExitHost, Wants};
use futures::stream::{FuturesUnordered, StreamExt};
use parking_lot::Mutex;
use std::collections::{BTreeSet, HashMap};
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use super::other_end::OtherEnd;
use super::served_routes::ServedRoutes;
use super::tap_udp::VpnTaps;
use super::tunnel::agent_ports::{TapEnds, TunnelTaps};
use super::tunnel::ports::{CitadelEnds, NotTaken};

/// How often a peer set aside is looked at.
const LOOK_AGAIN: Duration = Duration::from_secs(1);

/// A session's exit, off until it is started, and what it holds of the session's peers.
#[derive(Clone, Default)]
pub(crate) struct Offering {
    pub(crate) host: ExitHost<()>,
    /// Each peer's admission, held until its connection ends or the tunnel goes through it.
    admitted: Arc<Mutex<HashMap<u64, ExitAdmitted<()>>>>,
    /// The peers whose datagrams the tunnel has, or has until it lets go of them.
    aside: Arc<Mutex<BTreeSet<u64>>>,
    routes: ServedRoutes<VpnWant>,
}

impl Offering {
    /// Lets go of `server`, which the tunnel is about to go through; refused while the exit
    /// serves it, as their traffic would go round.
    #[cfg_attr(not(unix), allow(dead_code))]
    pub(crate) fn yield_to_tunnel(&self, server: OtherEnd) -> Result<(), NotTaken> {
        let Some(peer) = server.peer() else {
            return Ok(());
        };
        if self.host.serves(peer) {
            return Err(NotTaken::Unusable(VpnStopReason::WouldLoop));
        }
        let _ = self.aside.lock().insert(peer);
        self.routes.left(peer);
        drop(self.admitted.lock().remove(&peer));
        Ok(())
    }

    /// The peers with a tunnel through the exit now.
    pub(crate) fn users(&self) -> Vec<u64> {
        let known = self.host.known().into_iter().map(|(peer, (), _)| peer);
        let mut users: Vec<u64> = known.filter(|peer| self.host.serves(*peer)).collect();
        users.sort_unstable();
        users
    }

    /// `peer`'s channel ended: it is forgotten.
    pub(crate) fn left(&self, peer: u64) {
        let _ = self.aside.lock().remove(&peer);
        self.routes.left(peer);
        drop(self.admitted.lock().remove(&peer));
    }

    /// Wants VPN on the connection of each peer the exit serves now, and of no other. A peer served
    /// since the last look is wanted from here on.
    pub(crate) fn keep_served(&self) {
        self.routes.keep(|peer| self.host.serves(peer));
    }

    /// Admits every peer whose datagrams arrive or come free on `taps`, as `stands` says it
    /// stands once that is known. Peers are asked about side by side, as many as may
    /// be confirmed to it: one whose answer is slow holds up no other. `through` is the peer this account's
    /// tunnel goes through now. Runs until it is dropped.
    pub(crate) async fn admit_arrivals<F: Future<Output = Standing>>(
        &self,
        taps: &VpnTaps,
        through: impl Fn() -> Option<u64>,
        stands: impl Fn(u64) -> F,
    ) {
        let mut arrivals = taps.lock().arrivals();
        let _over = self.routes.until_dropped();
        let mut looks = tokio::time::interval(LOOK_AGAIN);
        let mut served = tokio::time::interval(LOOK_AGAIN);
        let mut asked = FuturesUnordered::new();
        let ask = |peer| {
            let standing = stands(peer);
            async move { (peer, standing.await) }
        };
        loop {
            let room = asked.len() < MAX_CONFIRMED;
            tokio::select! {
                // The workspace's server is no client of its members.
                Some(end) = arrivals.recv(), if room => asked.extend(end.peer().map(ask)),
                _ = looks.tick(), if room => {
                    let free: Vec<u64> = {
                        let now = through();
                        let mut aside = self.aside.lock();
                        let free = aside.iter().copied().filter(|p| now != Some(*p)).collect();
                        aside.retain(|peer| now == Some(*peer));
                        free
                    };
                    free.into_iter().for_each(|peer| asked.push(ask(peer)));
                }
                _ = served.tick() => self.keep_served(),
                Some((peer, standing)) = asked.next() => {
                    self.admit(taps, peer, standing, through() == Some(peer));
                }
            }
        }
    }

    /// Takes `peer`'s newest datagrams, or sets it aside while the tunnel has them. One whose
    /// connection is over is let go: a newer one arrives by itself.
    fn admit(&self, taps: &VpnTaps, peer: u64, standing: Standing, tunnelled: bool) {
        if tunnelled || taps.lock().followed(OtherEnd::Peer(peer)) {
            let _ = self.aside.lock().insert(peer);
            return;
        }
        let waiting = TapEnds(taps.clone()).take(peer);
        let taken = waiting.or_else(|_| TunnelTaps(taps.clone()).take(peer));
        match taken {
            Ok((source, sink)) => {
                let wanted = sink.clone();
                self.routes.admitted(peer, move || wanted.want());
                let (source, sink) = (Box::new(source), Box::new(sink));
                let admitted = self.host.admit(peer, (), standing, source, sink);
                drop(self.admitted.lock().insert(peer, admitted));
            }
            Err(NotTaken::StillClosing) => {
                let _ = self.aside.lock().insert(peer);
            }
            Err(NotTaken::NotYet | NotTaken::NoPath | NotTaken::Unusable(_)) => {}
        }
    }
}
