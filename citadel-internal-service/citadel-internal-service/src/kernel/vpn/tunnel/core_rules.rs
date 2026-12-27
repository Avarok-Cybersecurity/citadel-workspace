//! What of the tunnel the helper has in force on the machine, as far as it said, and so whether
//! an ending keeps the block (docs/plans/vpn/24). Only a turn-off or a pause has the agent put the
//! machine back while the kill switch is on: [`Lifts`] is the whole list, and
//! [`Tunnel::put_back`] takes nothing else. Every other ending goes through
//! [`Tunnel::hold_or_let_go`], which takes no reason: none of them lifts a block. The
//! block's time is the helper's to count, so that it ends with no agent too.

use citadel_internal_service_types::vpn::{VpnState, VpnTurnOffWait};

use super::core::{delay_ms, Command, Event, Phase, Tunnel, TurnedOnBy, TRIES};

/// Whether the tunnel's rules are on the machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum InForce {
    No,
    Yes,
    /// The helper went away while it was installing them.
    Unknown,
}

/// What the helper was asked to undo and did not confirm.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Undoing {
    Asked,
    NotAnswered { tries: u32 },
}

/// Everything the agent may take a block away for. What is not listed here keeps it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Lifts {
    /// The person turned the VPN off.
    TurnedOff,
    /// The person paused it: the block returns with the pause's end.
    Paused,
    /// The first start failed under a plan that made no tunnel: there was no block before it.
    NeverUp,
}

pub(super) type Next = (Option<Phase>, Vec<Command>);

#[derive(Debug)]
pub(super) struct Rules {
    pub(super) in_force: InForce,
    /// What was in force before the plan the helper is applying.
    pub(super) before: InForce,
    /// The helper was asked to block with no tunnel since the last one was applied.
    pub(super) held: bool,
    undoing: Option<Undoing>,
    /// How often in a row the helper went away, and when it last did.
    pub(super) losses: u32,
    pub(super) lost_ms: Option<u64>,
    /// Tried with no end: it was up before, or nobody is there to turn it on again.
    pub(super) keeps_trying: bool,
}

impl Rules {
    pub(super) fn new(turned_on_by: TurnedOnBy) -> Self {
        Self {
            in_force: InForce::No,
            before: InForce::No,
            held: false,
            undoing: None,
            losses: 0,
            lost_ms: None,
            keeps_trying: turned_on_by == TurnedOnBy::StartUpFile,
        }
    }
}

impl Tunnel {
    /// A tunnel that comes back by itself, `blocked` when an earlier one's rules are in force.
    pub(crate) fn resumed(mut self, blocked: bool) -> Self {
        if blocked {
            self.rules.in_force = InForce::Yes;
        }
        self.rules.keeps_trying = true;
        self
    }

    /// Whether the machine is, or may be, blocked with no tunnel to carry its traffic.
    pub(super) fn keeps_blocking(&self) -> bool {
        self.block_when_dropped && self.rules.in_force != InForce::No
    }

    /// Whether the kill switch blocks now, by what the helper last confirmed; `None` when it went
    /// away before it said.
    pub(crate) fn blocking(&self) -> Option<bool> {
        if matches!(self.phase, Phase::Connected { .. }) {
            return Some(false);
        }
        if !self.block_when_dropped {
            // Until the helper has let go, what was in force may still keep the traffic.
            return (!self.is_undoing()).then_some(false);
        }
        match self.rules.in_force {
            InForce::No => Some(false),
            InForce::Yes => Some(true),
            InForce::Unknown => None,
        }
    }

    /// No tunnel carries, for a reason nobody asked for: with the kill switch on the helper
    /// blocks; with it off everything goes back. Nothing in force needs neither.
    pub(super) fn hold_or_let_go(&mut self) -> Vec<Command> {
        let then = match (self.rules.in_force, self.block_when_dropped) {
            (InForce::No, _) => None,
            (InForce::Yes | InForce::Unknown, true) if self.rules.held => None,
            (InForce::Yes | InForce::Unknown, _) => Some(self.hold_or_stop()),
        };
        std::iter::once(Command::Quiet).chain(then).collect()
    }

    /// What is in force becomes the block, or goes where the kill switch is off.
    pub(super) fn hold_or_stop(&mut self) -> Command {
        match self.block_when_dropped {
            true => self.hold(),
            false => self.stop(),
        }
    }

    pub(super) fn hold(&mut self) -> Command {
        self.rules.held = true;
        Command::Hold {
            away_since_ms: self.away_since_ms,
        }
    }

    fn stop(&mut self) -> Command {
        self.rules.undoing = Some(Undoing::Asked);
        Command::Stop
    }

    /// Puts everything back at once, the block with it; nothing there needs nothing.
    pub(super) fn put_back(&mut self, by: Lifts) -> Vec<Command> {
        match by {
            Lifts::TurnedOff | Lifts::Paused | Lifts::NeverUp => {}
        }
        let there = self.rules.in_force != InForce::No || self.is_undoing();
        let stop = there.then(|| self.stop());
        std::iter::once(Command::Quiet).chain(stop).collect()
    }

    /// The tunnel is over in `phase` until the person or its settings start it again.
    pub(super) fn over(&mut self, phase: Phase) -> Next {
        (Some(phase), self.hold_or_let_go())
    }

    /// Whether a tunnel that failed `tries` times gives up: only one the person just turned on,
    /// which never was up. It blocks nothing.
    pub(super) fn gives_up(&self, tries: u32) -> bool {
        tries >= TRIES && !self.rules.keeps_trying && self.rules.in_force == InForce::No
    }

    /// Whether the helper has, or may have, anything of this tunnel's that stays: what the agent
    /// says for as long as it is alive.
    pub(crate) fn has_rules(&self) -> bool {
        self.rules.in_force != InForce::No && !self.is_undoing()
    }

    pub(super) fn is_undoing(&self) -> bool {
        self.rules.undoing.is_some()
    }

    /// The state while a turn-off waits for the helper: it is not off until that confirmed.
    pub(super) fn turning_off(&self) -> VpnState {
        let because = match self.rules.undoing {
            Some(Undoing::NotAnswered { .. }) => Some(VpnTurnOffWait::HelperNotAnswering),
            Some(Undoing::Asked) | None => None,
        };
        VpnState::TurningOff { because }
    }

    /// What the commands and the helper's applying change of the account of the rules.
    pub(super) fn follow_rules(&mut self, event: &Event, commands: &[Command]) {
        for command in commands {
            match command {
                Command::Open { .. } => {
                    // The next plan replaces what is there, undone or not.
                    self.rules.undoing = None;
                }
                Command::Apply(plan) => {
                    self.plan = Some(plan.clone());
                    self.rules.before = self.rules.in_force;
                    // Until it answers: a turn-off that comes first has something to undo.
                    self.rules.in_force = match self.rules.in_force {
                        InForce::No => InForce::Unknown,
                        there => there,
                    };
                }
                _ => {}
            }
        }
        if matches!(event, Event::Applied) {
            self.rules.in_force = InForce::Yes;
            self.rules.held = false;
            self.ends_ms = None;
            self.rules.keeps_trying = true;
        }
    }

    pub(super) fn put_back_done(&mut self) -> Next {
        // A plan handed over since then has its own answer to come.
        self.rules.before = InForce::No;
        self.rules.in_force = match self.phase {
            Phase::Applying { .. } => InForce::Unknown,
            _ => InForce::No,
        };
        self.rules.held = false;
        self.rules.undoing = None;
        self.ends_ms = None;
        self.helper_back()
    }

    pub(super) fn not_put_back(&mut self) -> Next {
        // `None`: turned on again meanwhile, and the new tunnel's plan replaces what is there.
        let tries = match self.rules.undoing {
            None => return (None, vec![]),
            Some(Undoing::Asked) => 0,
            Some(Undoing::NotAnswered { tries }) => tries,
        };
        let ms = delay_ms(tries);
        let tries = tries.saturating_add(1);
        self.rules.undoing = Some(Undoing::NotAnswered { tries });
        (None, vec![Command::StopIn { ms }])
    }
}
