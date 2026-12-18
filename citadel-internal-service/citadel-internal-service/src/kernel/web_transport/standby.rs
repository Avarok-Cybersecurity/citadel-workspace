//! Each session's WebTransport standby path: the route its server chose, and how the latest
//! measurement of it went. Held in memory per session, read by the network view
//! (topology/emit.rs), and forgotten with the session.

use super::measure::{judge, Measured};
use super::{RouteSignal, WebTransportProber, WebTransportRoute, WebTransportRouteCodec};
use crate::kernel::server_link::SessionLink;
use citadel_internal_service_types::WebTransportState;
use parking_lot::Mutex;
use std::collections::HashMap;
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
    next_tag: u64,
}

pub struct WebTransportStandby {
    codec: Arc<dyn WebTransportRouteCodec>,
    prober: Arc<dyn WebTransportProber>,
    state: Mutex<State>,
}

impl WebTransportStandby {
    pub fn new(
        codec: Arc<dyn WebTransportRouteCodec>,
        prober: Arc<dyn WebTransportProber>,
    ) -> Self {
        Self {
            codec,
            prober,
            state: Mutex::default(),
        }
    }

    /// Measures `cid`'s route now and every `REMEASURE_EVERY` until the session is forgotten or
    /// a newer loop for it starts (a reconnect installs the session again).
    pub async fn run(self: Arc<Self>, cid: u64, link: Arc<dyn SessionLink>) {
        let generation = self.begin(cid);
        while self.state.lock().generation.get(&cid) == Some(&generation) {
            self.measure_once(cid, link.as_ref()).await;
            crate::rt::time::sleep(REMEASURE_EVERY).await;
        }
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
        let Some(route) = self.ask(cid, link).await else {
            self.state.lock().views.remove(&cid);
            return;
        };
        self.record(cid, route.clone(), WebTransportState::Probing, None, None);
        let outcome = self.prober.probe(route.clone()).await;
        match judge(&outcome) {
            Ok(measured) => {
                self.record(cid, route, WebTransportState::Standby, Some(measured), None)
            }
            Err(failure) => {
                let why = format!("{:?}: {}", failure.stage, failure.reason);
                self.record(cid, route, WebTransportState::Unreachable, None, Some(why));
            }
        }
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
                state,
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
        state.pending.retain(|_, (owner, _)| *owner != cid);
    }
}
