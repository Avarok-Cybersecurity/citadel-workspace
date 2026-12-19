//! `WebTransportUpgrade::Upgrade`: stable first, then WebTransport with no interruption. The
//! session starts on its WebSocket. Every `sample_every` its route's edge is measured and its own
//! round trip taken; the policy (policy.rs) decides, and reattach v3's Migrate moves the live
//! session onto the edge, or home to its WebSocket, make-before-break.
//!
//! A heal of the session's link always redials its WebSocket (`WebTransportStandby::healed`),
//! and counts as going home. A server older than 0.12.16 takes no migrate: its session is never
//! moved, and nothing is dialled for it.

use super::carrier::{EdgeLink, HomeLink};
use super::policy::{Carrier, Decision, Sample, Standing, UpgradePolicy};
use super::seam::{ResumableLink, SessionMigrator};
use super::standby::{WebTransportStandby, REMEASURE_EVERY};
use super::WebTransportRoute;
use crate::kernel::server_link::SessionLink;
use citadel_io::time::Instant;
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::MigrateFailure;
use std::sync::Arc;

impl WebTransportStandby {
    pub(super) async fn upgrading(
        &self,
        cid: u64,
        generation: u64,
        link: Arc<dyn SessionLink>,
        migrator: Arc<dyn SessionMigrator>,
        policy: UpgradePolicy,
    ) {
        let mut standing = Standing::default();
        let mut route: Option<WebTransportRoute> = None;
        let mut asked: Option<Instant> = None;
        let mut believed = Carrier::WebSocket;
        while self.is_current(cid, generation) {
            if asked.is_none_or(|at| at.elapsed() >= REMEASURE_EVERY) {
                route = self.route(cid, link.as_ref()).await;
                asked = Some(Instant::now());
            }
            let carrier = self.carrier(cid);
            if believed == Carrier::WebTransport && carrier == Carrier::WebSocket {
                info!(target: "citadel::webtransport", "{cid}: healed onto its WebSocket");
                standing.hold(&policy, Instant::now());
            }
            believed = carrier;
            let edge = match &route {
                Some(route) => self.probe(cid, route.clone()).await,
                None => None,
            };
            let rtt = migrator.round_trip(cid, policy.probe_timeout).await;
            let sample = Sample {
                session_rtt_ms: rtt.map(|rtt| rtt.as_secs_f64() * 1000.0),
                edge,
            };
            let decision = policy.decide(&mut standing, carrier, &sample, Instant::now());
            let onto: Option<(Box<dyn ResumableLink>, Carrier)> = match (decision, &route) {
                (Decision::Upgrade, Some(route)) => {
                    match EdgeLink::new(route.clone(), policy.timings) {
                        Ok(edge) => Some((Box::new(edge), Carrier::WebTransport)),
                        Err(why) => {
                            warn!(target: "citadel::webtransport", "{cid}: the route cannot be moved onto: {why}");
                            standing.hold(&policy, Instant::now());
                            None
                        }
                    }
                }
                (Decision::FallBack, _) => Some((Box::new(HomeLink), Carrier::WebSocket)),
                _ => None,
            };
            if let Some(onto) = onto {
                let (session, by) = ((cid, generation), migrator.as_ref());
                believed = self.moved(session, by, onto, &mut standing, &policy).await;
            }
            // Nothing will move: the path is only measured, as `Measure` measures it.
            let next = match standing.is_never() {
                true => REMEASURE_EVERY,
                false => policy.sample_every,
            };
            crate::rt::time::sleep(next).await;
        }
    }

    /// Moves session `(cid, generation)` onto `onto`, which `carrier` carries, and returns what
    /// carries it after.
    async fn moved(
        &self,
        (cid, generation): (u64, u64),
        migrator: &dyn SessionMigrator,
        (onto, carrier): (Box<dyn ResumableLink>, Carrier),
        standing: &mut Standing,
        policy: &UpgradePolicy,
    ) -> Carrier {
        let name = onto.describe();
        let outcome = migrator.migrate(cid, onto).await;
        if !self.is_current(cid, generation) {
            return self.carrier(cid);
        }
        match outcome {
            Ok(()) => {
                info!(target: "citadel::webtransport", "{cid}: moved onto {name}");
                self.carry(cid, carrier);
                if carrier == Carrier::WebSocket {
                    standing.hold(policy, Instant::now());
                }
            }
            Err(MigrateFailure::ServerPredatesMigrate) => {
                info!(target: "citadel::webtransport", "{cid}: the server predates 0.12.16; the session stays on its WebSocket");
                standing.never();
            }
            Err(failure) => {
                warn!(target: "citadel::webtransport", "{cid}: the move onto {name} failed: {failure}");
                standing.hold(policy, Instant::now());
            }
        }
        self.carrier(cid)
    }
}
