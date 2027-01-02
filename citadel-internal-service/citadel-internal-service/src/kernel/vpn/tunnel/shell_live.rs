//! What the shell looks at while its tunnel runs, and what the page is told of it.

use citadel_internal_service_types::vpn::{VpnLive, VpnState};
use citadel_sdk::vpn::citadel_vpn::{Grant, Kept};
use citadel_vpn_helper_client::wire::ALIVE_EVERY_SECS;
use futures::future::BoxFuture;
use std::time::Duration;
use tokio::time::Instant;

use super::super::ask::TunnelStatus;
use super::super::core::{Event, Tunnel};
use super::super::ports::{CitadelEnds, Helper, News, Surroundings};
use super::{Call, Shell, LOOK_EVERY};
use crate::kernel::vpn::store::Known;

/// What the page is told of `core`, `grant` being the one its tunnel runs on.
pub(super) fn status_of(
    core: &Tunnel,
    grant: Option<&Grant>,
    live: Option<VpnLive>,
    kept: Option<Kept>,
) -> TunnelStatus {
    let state = core.state();
    let resolvers = match (state, grant) {
        (VpnState::Connected, Some(grant)) => grant.resolvers.clone(),
        _ => Vec::new(),
    };
    TunnelStatus {
        state,
        server: core.server(),
        resolvers,
        live,
        blocking: core.blocking(),
        kept: kept.filter(|_| state == VpnState::Connected),
    }
}

impl<H: Helper, E: CitadelEnds, S: Surroundings> Shell<H, E, S> {
    /// Returns once the path of the tunnel that runs may have changed.
    pub(super) fn path_moves(&self) -> BoxFuture<'static, ()> {
        match self.core.runs_to() {
            Some(server) => self.around.paths().moves(server),
            None => Box::pin(std::future::pending()),
        }
    }

    /// What looking at the path says.
    pub(super) fn looked(&mut self) -> Event {
        let runs_to = self.core.runs_to();
        Event::PathLooked {
            carries: runs_to.is_some_and(|server| self.around.paths().now(server).is_some()),
        }
    }

    /// Acts on what the helper did by itself. A call that has it answers for its connection itself.
    pub(super) fn hear_news(&mut self) {
        let news = self.helper.try_lock().and_then(|mut helper| helper.news());
        match news {
            None => {}
            Some(News::Gone) => self.feed(Event::HelperGone {
                now_ms: self.around.now_ms(),
            }),
            Some(News::Ended(tunnel)) => {
                self.feed(Event::TookForDead);
                self.saves_the_end(tunnel, false);
            }
            // From outside this agent, and the person's all the same.
            Some(News::TurnedOff(tunnel)) => {
                self.feed(Event::TurnOff);
                self.saves_the_end(tunnel, true);
            }
        }
    }

    /// The helper forgets the end once it is saved here: an agent that ends before that is told
    /// again at its next start.
    fn saves_the_end(&self, tunnel: u64, turned_off: bool) {
        let saved = self.around.save_end(Known { tunnel, turned_off });
        let (generation, calls) = (self.generation, self.calls.clone());
        drop(tokio::spawn(async move {
            if saved.await {
                let _gone = calls.send((generation, Call::EndHeard));
            }
        }));
    }

    /// Tells the helper that this loop runs, for as long as something of the tunnel's is in force:
    /// it takes silence for an agent that hangs. Said from the loop and from nowhere else.
    pub(super) fn says_it_is_alive(&mut self) {
        let every = Duration::from_secs(ALIVE_EVERY_SECS.into());
        if !self.core.has_rules() {
            self.said_alive = None;
        } else if self.said_alive.is_none_or(|last| last.elapsed() >= every) {
            self.said_alive = Some(Instant::now());
            self.call(Call::Alive);
        }
    }

    /// Tells the page of the tunnel where that says something new, and of a running one again
    /// when its time has come.
    pub(super) fn tell(&mut self) {
        let route = match (self.core.state(), self.core.runs_to()) {
            (VpnState::Connected, Some(server)) => self.around.paths().now(server),
            _ => None,
        };
        let due = match route {
            Some(route) => {
                let when = (Instant::now(), LOOK_EVERY);
                let now_ms = self.around.now_ms();
                self.reports.look(route, &self.traffic, now_ms, when)
            }
            None => {
                self.reports.end();
                false
            }
        };
        let status = status_of(
            &self.core,
            self.grant.as_ref(),
            self.reports.live(),
            self.kept,
        );
        self.status
            .send_if_modified(|now| std::mem::replace(now, status.clone()) != status || due);
    }
}
