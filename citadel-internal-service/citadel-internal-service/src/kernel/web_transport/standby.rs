//! Each session's WebTransport path: the route its server chose, how the latest measurement of
//! it went, and whether it carries the session (`upgrade`). Held in memory per session, read by
//! the network view (topology/emit.rs), and forgotten with the session.

use super::measure::{judge, Measured};
use super::policy::{Carrier, UpgradePolicy};
use super::seam::SessionMigrator;
use super::{RouteSignal, WebTransportProber, WebTransportRoute, WebTransportRouteCodec};
use crate::kernel::server_link::SessionLink;
use citadel_internal_service_types::WebTransportState;
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::oneshot;

/// How long the server's answer is waited on. Off every path a window waits for.
pub const ANSWER_TIMEOUT: Duration = Duration::from_secs(5);
/// How often a living session's route is asked for and measured again: the server's choice
/// follows the relays' health and load, and a path's figures go stale.
pub const REMEASURE_EVERY: Duration = Duration::from_secs(600);

/// What the view draws for one session.
#[derive(Debug, Clone, PartialEq)]
pub struct StandbyView {
    pub route: WebTransportRoute,
    pub state: WebTransportState,
    pub measured: Option<Measured>,
    pub failure: Option<String>,
}

#[derive(Default)]
struct State {
    views: HashMap<u64, StandbyView>,
    pending: HashMap<u64, (u64, oneshot::Sender<RouteSignal>)>,
    /// A session's measuring loop runs while its generation is current.
    generation: HashMap<u64, u64>,
    /// Sessions WebTransport carries; every other one rides its WebSocket.
    on_webtransport: HashSet<u64>,
    next_tag: u64,
}

pub struct WebTransportStandby {
    codec: Arc<dyn WebTransportRouteCodec>,
    prober: Arc<dyn WebTransportProber>,
    /// `Some` when a good path is moved onto (`WebTransportUpgrade::Upgrade`).
    pub(super) upgrade: Option<UpgradePolicy>,
    state: Mutex<State>,
}

impl WebTransportStandby {
    pub fn new(
        codec: Arc<dyn WebTransportRouteCodec>,
        prober: Arc<dyn WebTransportProber>,
        upgrade: Option<UpgradePolicy>,
    ) -> Self {
        Self {
            codec,
            prober,
            upgrade,
            state: Mutex::default(),
        }
    }

    /// Measures `cid`'s route every `REMEASURE_EVERY`, or samples it and moves the session through
    /// `migrator` when upgrading (upgrade.rs), until it is forgotten or a newer loop starts.
    pub async fn run(
        self: Arc<Self>,
        cid: u64,
        link: Arc<dyn SessionLink>,
        migrator: Arc<dyn SessionMigrator>,
    ) {
        let generation = self.begin(cid);
        if let Some(policy) = self.upgrade.clone() {
            return self
                .upgrading(cid, generation, link, migrator, policy)
                .await;
        }
        while self.is_current(cid, generation) {
            self.measure_once(cid, link.as_ref()).await;
            crate::rt::time::sleep(REMEASURE_EVERY).await;
        }
    }

    pub(super) fn is_current(&self, cid: u64, generation: u64) -> bool {
        self.state.lock().generation.get(&cid) == Some(&generation)
    }

    /// `cid`'s session is (again) up: any older loop for it stops at its next turn.
    pub(crate) fn begin(&self, cid: u64) -> u64 {
        let mut state = self.state.lock();
        let next = state.generation.get(&cid).map_or(0, |g| g.wrapping_add(1));
        state.generation.insert(cid, next);
        next
    }

    /// One question and, when a route comes back, one measurement of it.
    pub async fn measure_once(&self, cid: u64, link: &dyn SessionLink) {
        if let Some(route) = self.route(cid, link).await {
            self.probe(cid, route).await;
        }
    }

    /// The route `cid`'s server chooses now; `None` (and no view) when it offers none.
    pub(super) async fn route(
        &self,
        cid: u64,
        link: &dyn SessionLink,
    ) -> Option<WebTransportRoute> {
        let route = self.ask(cid, link).await;
        if route.is_none() {
            self.state.lock().views.remove(&cid);
        }
        route
    }

    /// One measurement of `route`, recorded as `cid`'s view; its figures when the edge works.
    pub(super) async fn probe(&self, cid: u64, route: WebTransportRoute) -> Option<Measured> {
        if self.view(cid).is_none_or(|view| view.route != route) {
            self.record(cid, route.clone(), WebTransportState::Probing, None, None);
        }
        let outcome = self.prober.probe(route.clone()).await;
        match judge(&outcome) {
            Ok(measured) => {
                let figures = Some(measured.clone());
                self.record(cid, route, WebTransportState::Standby, figures, None);
                Some(measured)
            }
            Err(failure) => {
                let why = format!("{:?}: {}", failure.stage, failure.reason);
                self.record(cid, route, WebTransportState::Unreachable, None, Some(why));
                None
            }
        }
    }

    /// Which transport carries `cid` now.
    pub(super) fn carrier(&self, cid: u64) -> Carrier {
        match self.state.lock().on_webtransport.contains(&cid) {
            true => Carrier::WebTransport,
            false => Carrier::WebSocket,
        }
    }

    /// `cid` is now carried by `carrier`; its view says so.
    pub(super) fn carry(&self, cid: u64, carrier: Carrier) {
        let mut held = self.state.lock();
        let active = carrier == Carrier::WebTransport;
        match active {
            true => held.on_webtransport.insert(cid),
            false => held.on_webtransport.remove(&cid),
        };
        if let Some(view) = held.views.get_mut(&cid) {
            view.state = shown(view.state, active);
        }
    }

    /// `cid`'s link was healed: the heal redials the session's WebSocket, whatever carried it.
    pub fn healed(&self, cid: u64) {
        self.carry(cid, Carrier::WebSocket);
    }

    fn record(
        &self,
        cid: u64,
        route: WebTransportRoute,
        state: WebTransportState,
        measured: Option<Measured>,
        failure: Option<String>,
    ) {
        let mut held = self.state.lock();
        // A session forgotten while it was being measured stays forgotten.
        if held.generation.contains_key(&cid) {
            let view = StandbyView {
                route,
                state: shown(state, held.on_webtransport.contains(&cid)),
                measured,
                failure,
            };
            held.views.insert(cid, view);
        }
    }

    async fn ask(&self, cid: u64, link: &dyn SessionLink) -> Option<WebTransportRoute> {
        let (tag, answer) = {
            let mut state = self.state.lock();
            let tag = state.next_tag;
            state.next_tag = tag.wrapping_add(1);
            let (tx, rx) = oneshot::channel();
            state.pending.insert(tag, (cid, tx));
            (tag, rx)
        };
        let sent = match self.codec.route_query(tag) {
            Ok(frame) => link.send_to_server(cid, frame).await,
            Err(err) => Err(err),
        };
        let answer = match sent {
            Ok(()) => crate::rt::time::timeout(ANSWER_TIMEOUT, answer).await.ok(),
            Err(_) => None,
        };
        self.state.lock().pending.remove(&tag);
        match answer {
            Some(Ok(RouteSignal::Answer { route, .. })) => route.map(|r| *r),
            _ => None,
        }
    }

    /// Whether `frame` goes on to `cid`'s windows: no route answer does, asked for or not.
    pub fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool {
        let signal = self.codec.classify(frame);
        let RouteSignal::Answer { tag, .. } = &signal else {
            return true;
        };
        let mut state = self.state.lock();
        if state
            .pending
            .get(tag)
            .is_some_and(|(owner, _)| *owner == cid)
        {
            if let Some((_, waiter)) = state.pending.remove(tag) {
                let _ = waiter.send(signal);
            }
        }
        false
    }

    /// The session's standby path, if its server offered one.
    pub fn view(&self, cid: u64) -> Option<StandbyView> {
        self.state.lock().views.get(&cid).cloned()
    }

    /// The session ended: its loop stops at its next turn and its view goes.
    pub fn forget(&self, cid: u64) {
        let mut state = self.state.lock();
        state.views.remove(&cid);
        state.generation.remove(&cid);
        state.on_webtransport.remove(&cid);
        state.pending.retain(|_, (owner, _)| *owner != cid);
    }
}

/// What the view says of a path measured `state`: a working path that carries the session is
/// `Active`, and one that no longer does is a `Standby` again.
fn shown(state: WebTransportState, carries: bool) -> WebTransportState {
    match (state, carries) {
        (WebTransportState::Standby, true) => WebTransportState::Active,
        (WebTransportState::Active, false) => WebTransportState::Standby,
        (state, _) => state,
    }
}
