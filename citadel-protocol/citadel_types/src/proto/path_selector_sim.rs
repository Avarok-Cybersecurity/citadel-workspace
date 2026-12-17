//! A simulated multi-path network: paths fail, recover and degrade over simulated time; an ideal
//! shell carries out every move the selector asks for onto a working path. Each behaviour has a
//! negative control that changes the one input it depends on and shows the outcome change.

use super::*;
use crate::proto::PathMeasurement;
use crate::proto::RankedPath::{CloudflareTurn, Direct, OwnedRelay, ServerRelay};

pub(super) struct Sim {
    pub(super) now: Duration,
    pub(super) current: RankedPath,
    pub(super) paths: Vec<PathView>,
    pub(super) selector: PathSelector,
    pub(super) cfg: PathSwitchConfig,
    pub(super) last: Option<Step>,
}

fn view(path: RankedPath, rtt_ms: Option<u64>) -> PathView {
    PathView {
        path,
        health: PathHealth::Working,
        measurement: PathMeasurement {
            rtt: rtt_ms.map(Duration::from_millis),
            ..PathMeasurement::NONE
        },
    }
}

impl Sim {
    pub(super) fn new(
        traffic: TrafficClass,
        current: RankedPath,
        paths: &[(RankedPath, Option<u64>)],
    ) -> Self {
        Self {
            now: Duration::ZERO,
            current,
            paths: paths.iter().map(|(p, rtt)| view(*p, *rtt)).collect(),
            selector: PathSelector::new(traffic),
            cfg: PathSwitchConfig::OWNER_DEFAULT,
            last: None,
        }
    }

    fn path(&mut self, path: RankedPath) -> &mut PathView {
        self.paths
            .iter_mut()
            .find(|v| v.path == path)
            .expect("a simulated path")
    }

    pub(super) fn set(&mut self, path: RankedPath, health: PathHealth) {
        self.path(path).health = health;
    }

    pub(super) fn set_rtt(&mut self, path: RankedPath, ms: u64) {
        self.path(path).measurement.rtt = Some(Duration::from_millis(ms));
    }

    /// Advances `secs` one second at a time, moving wherever asked if the target works.
    pub(super) fn run(&mut self, secs: u64) -> Step {
        for _ in 0..secs.max(1) {
            self.now += Duration::from_secs(1);
            let measured_for = self.now;
            for v in &mut self.paths {
                v.measurement.measured_for = measured_for;
            }
            let current = *self.paths.iter().find(|v| v.path == self.current).unwrap();
            let others: Vec<PathView> = self
                .paths
                .iter()
                .filter(|v| v.path != self.current)
                .copied()
                .collect();
            let step = self.selector.step(
                self.now,
                &current,
                &others,
                &PathRanking::OWNER_DEFAULT,
                &self.cfg,
            );
            if let Some(to) = step.move_to {
                if self
                    .paths
                    .iter()
                    .any(|v| v.path == to && v.health == PathHealth::Working)
                {
                    self.current = to;
                }
            }
            self.last = Some(step);
        }
        self.last.unwrap()
    }
}

pub(super) fn reliable_on_direct() -> Sim {
    Sim::new(
        TrafficClass::Reliable,
        Direct,
        &[
            (Direct, Some(20)),
            (OwnedRelay, Some(40)),
            (CloudflareTurn, Some(50)),
            (ServerRelay, None),
        ],
    )
}
