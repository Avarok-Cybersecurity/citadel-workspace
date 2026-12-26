//! The engine as the agent meets it (12.3). An unfinished restore never ends the helper: it keeps
//! listening, greets with what it could not undo, refuses new tunnels, and tries again on every
//! greeting and request and every `retry_every` seconds (named on the command line; there is no
//! default). Pure over the ports; `server` does the socket.

use std::num::NonZeroU64;

use citadel_vpn_helper_client::wire::{Apply, Refusal, Request, Response, HELPER_PROTOCOL};

use crate::core::route::Gateways;
use crate::engine::{Engine, Up};
use crate::ports::{JournalStore, Os};

/// What one request gets: the answer, the device's descriptor with it, and whether the connection
/// is greeted after it.
pub struct Answer<H> {
    pub response: Response,
    pub handover: Option<H>,
    pub greeted: bool,
}

pub struct Service<O: Os, J: JournalStore> {
    pub engine: Engine<O, J>,
    retry_every: NonZeroU64,
    last_try: u64,
    /// The default routes at the last look.
    pub(crate) gateways: Option<Gateways>,
}

fn secs(d: std::time::Duration) -> u32 {
    u32::try_from(d.as_secs()).unwrap_or(u32::MAX)
}

impl<O: Os, J: JournalStore> Service<O, J> {
    /// Recovers once, first thing. A failure is kept and logged, never returned.
    pub fn start(engine: Engine<O, J>, retry_every: NonZeroU64, now: u64) -> Self {
        let mut s = Self {
            engine,
            retry_every,
            last_try: now,
            gateways: None,
        };
        s.try_recover(now);
        s
    }

    fn try_recover(&mut self, now: u64) {
        self.last_try = now;
        match self.engine.again(now) {
            Ok(Some(left)) => {
                log::info!("VPN helper: holding the rules for {}s more", left.as_secs())
            }
            Ok(None) => {}
            Err(u) => log::error!("VPN helper: recovery failed, trying again later: {u}"),
        }
    }

    /// One request on a connection that passed the caller check.
    pub fn handle(&mut self, request: Request, greeted: bool, now: u64) -> Answer<O::Handover> {
        let only = |response| Answer {
            response,
            handover: None,
            greeted,
        };
        match (request, greeted) {
            // An agent in another version is told so and kept: it may still turn the VPN off.
            (Request::Hello { protocol }, false) => {
                let response = self.greet(protocol, now);
                let greeted = matches!(response, Response::Welcome { .. });
                Answer {
                    response,
                    handover: None,
                    greeted,
                }
            }
            // The caller check is what Stop needs, whatever the greeting said, or none.
            (Request::Stop, _) => only(match self.stop() {
                Ok(()) => Response::Stopped,
                Err(r) => Response::Refused(r),
            }),
            (Request::Hello { .. }, true) | (Request::Apply(_) | Request::Hold { .. }, false) => {
                only(Response::Refused(Refusal::NotGreeted))
            }
            (Request::Hold { session_back }, true) => only(self.hold(session_back, now)),
            (Request::Apply(apply), true) => match self.apply(apply, now) {
                Ok(up) => Answer {
                    response: Response::Applied { device: up.device },
                    handover: Some(up.handover),
                    greeted,
                },
                Err(r) => only(Response::Refused(r)),
            },
        }
    }

    /// A request is also a try: the person may have fixed what stopped the last one.
    fn retry(&mut self, now: u64) {
        if self.engine.stuck().is_some() {
            self.try_recover(now);
        }
    }

    /// The answer to `Hello`. Only `Welcome` greets.
    pub fn greet(&mut self, protocol: u16, now: u64) -> Response {
        if protocol != HELPER_PROTOCOL {
            return Response::Update {
                helper: HELPER_PROTOCOL,
            };
        }
        self.retry(now);
        match self.engine.stuck() {
            Some(at) => Response::RecoveryFailed { at },
            None => Response::Welcome {
                protocol,
                hold_left_secs: self.engine.hold_left(now).map(secs),
            },
        }
    }

    pub fn apply(&mut self, apply: Apply, now: u64) -> Result<Up<O::Handover>, Refusal> {
        self.retry(now);
        let up = self.engine.apply(apply)?;
        self.gateways = None; // The next look compares with what this apply read.
        Ok(up)
    }

    pub fn stop(&mut self) -> Result<(), Refusal> {
        self.engine.stop().map_err(|u| {
            log::error!("VPN helper: stopping failed: {u}");
            Refusal::RecoveryFailed { at: u.at }
        })
    }

    fn hold(&mut self, session_back: bool, now: u64) -> Response {
        self.retry(now);
        if let Some(at) = self.engine.stuck() {
            return Response::Refused(Refusal::RecoveryFailed { at });
        }
        match self.engine.agent_blocks(session_back) {
            Ok(true) => {
                let left_secs = self.engine.hold_left(now).map(secs);
                log::info!("VPN helper: blocking for the agent; the clock has {left_secs:?}s left");
                Response::Held { left_secs }
            }
            Ok(false) => Response::Refused(Refusal::NothingToHold),
            Err(u) => {
                log::error!("VPN helper: blocking failed: {u}");
                Response::Refused(Refusal::RecoveryFailed { at: u.at })
            }
        }
    }

    /// The agent's connection closed without a stop.
    pub fn agent_gone(&mut self, now: u64) {
        match self.engine.agent_gone(now) {
            Ok(Some(left)) => {
                log::info!(
                    "VPN helper: the agent went; holding for {}s",
                    left.as_secs()
                )
            }
            Ok(None) => {}
            Err(u) => log::error!("VPN helper: restoring after the agent went failed: {u}"),
        }
    }

    /// The schedule: a due try of an unfinished restore, otherwise the end of a hold.
    pub fn tick(&mut self, now: u64) {
        if self.engine.stuck().is_some() {
            if self.due(now) {
                self.try_recover(now);
            }
            return;
        }
        if let Err(u) = self.engine.tick(now) {
            log::error!("VPN helper: ending the hold failed: {u}");
        }
    }

    /// Whether an unfinished restore is due another try. A clock that jumped either way counts
    /// as time passed: a stuck helper never waits on a clock it cannot trust.
    pub fn due(&self, now: u64) -> bool {
        self.engine.stuck().is_some() && now.abs_diff(self.last_try) >= self.retry_every.get()
    }
}
