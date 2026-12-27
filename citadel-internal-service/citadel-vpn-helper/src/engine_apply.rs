//! Applying a Plan (06 §6.1, §6.6). What was in force before decides what a failure goes back to:
//! nothing, or a hold. A kill switch is never lifted by an apply that did not finish: a different
//! Plan over a tunnel that holds is begun over its hold, an apply over a hold carries that hold in
//! its journal until its own rules are in force, and a failure or a crash returns to it.

use std::io;

use citadel_vpn::{OnAgentGone, Plan, Step};
use citadel_vpn_helper_client::wire::{Apply, Refusal, Stuck};

use crate::core::admit::admit;
use crate::core::journal::{stuck_at, Journal, State};
use crate::core::route::route_for;
use crate::engine::{Engine, Unrestored, Up};
use crate::ports::{JournalStore, Os};

fn at_step(i: usize) -> u16 {
    u16::try_from(i).unwrap_or(u16::MAX)
}

/// Whether `b` is the tunnel `a` already is, but for the local network option.
fn same_tunnel(a: &Plan, b: &Plan) -> bool {
    [true, false].iter().any(|l| a.with_local_network(*l) == *b)
}

impl<O: Os, J: JournalStore> Engine<O, J> {
    pub fn apply(&mut self, apply: Apply) -> Result<Up<O::Handover>, Refusal> {
        admit(&apply)?;
        if let Some(at) = self.stuck {
            return Err(Refusal::RecoveryFailed { at });
        }
        let before = self.journal.as_ref().map(|j| {
            let same = same_tunnel(&j.apply.plan, &apply.plan);
            (j.state.clone(), same, j.apply.plan.on_agent_gone)
        });
        let unfinished = |u: Unrestored| Refusal::RecoveryFailed { at: u.at };
        let held = match before {
            None => None,
            Some((State::Up, true, _)) => return self.in_place(apply),
            Some((State::Up, false, OnAgentGone::Hold)) => {
                match self.clock() {
                    // A clock that runs is not lost with an apply that does not finish.
                    Some((since, why)) => self.hold(since, why),
                    None => self.block(),
                }
                .map_err(unfinished)?;
                Some(self.release_held()?)
            }
            Some((State::Holding { .. } | State::Blocked, _, _)) => Some(self.release_held()?),
            Some(_) => {
                self.restore().map_err(unfinished)?;
                None
            }
        };
        let gateways = self
            .os
            .gateways()
            .map_err(|_| Refusal::Failed { step: 0 })?;
        self.journal = Some(match held {
            Some(h) => Journal::over_hold(apply, gateways, h),
            None => Journal::new(apply, gateways),
        });
        self.is_the_callers();
        let steps = self.journal().apply.plan.steps.clone();
        let mut handover = None;
        for (i, step) in steps.iter().enumerate() {
            if let Err(err) = self.take(i, step, &mut handover) {
                log::error!(target: "citadel", "VPN helper: step {i} failed: {err}");
                return Err(self.unwind(i));
            }
        }
        if let Err(err) = self.finish(steps.len()) {
            log::error!(target: "citadel", "VPN helper: finishing the apply failed: {err}");
            return Err(self.unwind(steps.len().saturating_sub(1)));
        }
        self.follow_or_say();
        let device = self
            .journal()
            .device
            .clone()
            .expect("the first step opened it");
        let handover = handover.expect("the first step opened it");
        Ok(Up { device, handover })
    }

    /// Every step taken: this Plan's own rules replace whatever held, then the journal says up
    /// and forgets the hold it was begun over.
    fn finish(&mut self, all: usize) -> io::Result<()> {
        let own = self.rules(all);
        if own.rules.is_empty() || self.journal().over.is_some() {
            self.put_rules(&own)?;
        }
        let j = self.journal_mut();
        j.over = None;
        j.state = State::Up;
        self.save()
    }

    /// A failed apply goes back to what was in force before it: a block, or nothing.
    fn unwind(&mut self, i: usize) -> Refusal {
        let back = match self.journal().over.is_some() {
            // To a block with no clock, also over a hold that had one: an agent with a Plan has a
            // grant, so its session is back.
            true => self.back_to_hold().and_then(|_| self.block()),
            false => self.off(),
        };
        match back {
            Ok(()) => Refusal::Failed { step: at_step(i) },
            Err(u) => Refusal::RecoveryFailed { at: u.at },
        }
    }

    /// The hold's own releases, finished before anything is begun over it: one that failed then
    /// (its DNS, say) would otherwise be recorded as the "before" of the new Plan. The hold stays.
    fn release_held(&mut self) -> Result<Journal, Refusal> {
        let held = self.journal().clone();
        for i in (0..held.begun).rev() {
            if let Err(err) = self.undo(&held, i, &held.apply.plan.steps[i], false) {
                log::error!(target: "citadel", "VPN helper: releasing step {i} of the hold failed: {err}");
                let at = Unrestored::of(stuck_at(&held.apply.plan.steps[i]), err).at;
                return Err(Refusal::RecoveryFailed { at });
            }
        }
        if let Err(err) = self.unlink(&held) {
            log::error!(target: "citadel", "VPN helper: releasing the hold's link routes failed: {err}");
            let at = Unrestored::of(Stuck::Route, err).at;
            return Err(Refusal::RecoveryFailed { at });
        }
        Ok(held)
    }

    /// The firewall is already in force, so a route table that cannot be read or put right
    /// blocks traffic and lets none out: said, not fatal.
    fn follow_or_say(&mut self) {
        self.settled = false;
        if let Err(err) = self.follow_network() {
            log::error!(target: "citadel", "VPN helper: following the network failed: {err}");
        }
    }

    /// New carriers, or the local network option switched: the rules are replaced at once and
    /// the tunnel stays.
    fn in_place(&mut self, apply: Apply) -> Result<Up<O::Handover>, Refusal> {
        let failed = |_| Refusal::Failed { step: 0 };
        self.journal_mut().apply = apply;
        self.save().map_err(failed)?;
        let steps = self.journal().begun;
        self.os.install_rules(&self.rules(steps)).map_err(failed)?;
        self.follow_or_say();
        let device = self
            .journal()
            .device
            .clone()
            .expect("an Up journal has its device");
        let handover = self.os.handover(&device).map_err(failed)?;
        Ok(Up { device, handover })
    }

    fn take(
        &mut self,
        i: usize,
        step: &Step,
        handover: &mut Option<O::Handover>,
    ) -> io::Result<()> {
        if let Step::SetDns { .. } = step {
            let dev = self.device()?;
            let before = self.os.read_dns(&dev)?;
            self.journal_mut().dns_before = Some(before);
        }
        self.journal_mut().begun = i + 1;
        self.save()?;
        match step {
            Step::OpenDevice { mtu } => {
                let opened = self.os.open_device(*mtu)?;
                self.journal_mut().device = Some(opened.name);
                *handover = Some(opened.handover);
                self.save()
            }
            Step::AddAddress { addr, prefix } => {
                let dev = self.device()?;
                self.os.add_address(&dev, *addr, *prefix)
            }
            Step::AddRoute { net, via } => {
                let j = self.journal();
                match route_for(*net, *via, j.device.as_deref(), &j.gateways) {
                    Some(route) => self.os.add_route(&route),
                    None => Ok(()),
                }
            }
            Step::SetDns { resolvers } => {
                let dev = self.device()?;
                let before = self.journal().dns_before.clone().expect("journalled above");
                self.os.set_dns(&dev, resolvers, &before)
            }
            Step::Firewall(_) => self.os.install_rules(&self.rules(i + 1)),
            Step::ExitEgress(_) => Err(io::Error::other("an exit's step on a client")),
        }
    }
}
