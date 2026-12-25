//! The datagram pair setting's shell: what an end does at each event of a pair's life. Pure:
//! no I/O, no clock, no randomness; the driver feeds events in and carries the steps out.
//!
//! The rules (plan 15 §15.6, as the plan's author set them for this setting):
//! - Agreeing settles the pair's coordinates and nothing more. Taking a seat and proving it come
//!   after, and never feed the negotiator: a refused seat or a failed proof is seen by each end by
//!   itself. (The negotiator's failure path is its deliberate drop, closed for the connection's
//!   life, so nothing here ever reports a failure to it.)
//! - Only the Leader (the lower CID) mints an opening seat; a Loser that wants a pair proposes
//!   `Wanted`, which costs nothing, and the Leader answers it with `Pair` or `None`.
//! - Every attempt is a new agreement with a fresh nonce, and the opener sits down on the
//!   agreement, not when it mints, so both ends sit down together inside the edge's alone limit.
//!   After a failed attempt only the Leader starts the next, so two ends failing together make one
//!   new attempt, not two; after [`PAIR_ATTEMPTS`] it proposes `None`.
//! - A renewal in the same seat, while the pair is up, is not a negotiation.
//! - The negotiator's drop ends pair negotiation on the connection, never the connection.

use super::lifetime::{SeatEnded, SeatStep};
use citadel_negotiation::settings::DatagramPair;

/// How many attempts the Leader makes before it proposes `None`.
pub const PAIR_ATTEMPTS: u8 = 3;

/// The nonce and relay a seat is asked for with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PairCoordinates {
    pub nonce: String,
    pub relay_id: String,
}

/// What happened.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PairEvent {
    /// This end wants a pair (no direct path carries its datagrams, and something must go).
    Wanted,
    /// Both ends agreed on this value (the negotiator's `Applied`).
    Agreed(DatagramPair),
    /// The Leader's opening seat: granted at these coordinates, or not to be had.
    Minted(Option<PairCoordinates>),
    /// This end's seat was taken and proven, or not.
    SeatTaken(bool),
    /// This end's seat's session ended.
    SeatEnded(SeatEnded),
    /// A seat is due for renewal (`lifetime::renew_at`).
    RenewDue,
    /// The negotiator dropped: no more pair negotiation on this connection.
    Dropped,
}

/// What to do.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PairStep {
    /// Propose this value on the lane.
    Propose(DatagramPair),
    /// (Leader) ask the workspace server for an opening seat, with a fresh nonce and no relay.
    MintOpening,
    /// Open and prove this end's seat at these coordinates, asking for it first unless this end
    /// minted it; then hand it to the connection.
    TakeSeat {
        coordinates: PairCoordinates,
        minted: bool,
    },
    /// Ask for the same seat again and open a new session in it, which replaces the old.
    Renew(PairCoordinates),
    /// Close this end's seat, if one is open: the channel falls back to the connection's path.
    CloseSeat,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Phase {
    Idle,
    /// (Leader) asking for an opening seat.
    Minting,
    /// (Leader) holding an opening seat, proposed and not yet agreed.
    Proposed(PairCoordinates),
    /// Taking the agreed seat.
    Taking(PairCoordinates),
    /// The seat is proven and carries the channel.
    Up(PairCoordinates),
    Closed,
}

/// One end's shell for one connection.
#[derive(Clone, Debug)]
pub struct PairShell {
    leader: bool,
    phase: Phase,
    attempts: u8,
    renewing: bool,
}

impl PairShell {
    /// `leader`: this end has the lower CID (`policy::opens_datagram_pair`).
    pub fn new(leader: bool) -> Self {
        Self {
            leader,
            phase: Phase::Idle,
            attempts: 0,
            renewing: false,
        }
    }

    /// Whether pair negotiation has ended on this connection.
    pub fn is_closed(&self) -> bool {
        self.phase == Phase::Closed
    }

    pub fn step(&mut self, event: PairEvent) -> Vec<PairStep> {
        if self.phase == Phase::Closed {
            return Vec::new();
        }
        match event {
            PairEvent::Dropped => {
                self.phase = Phase::Closed;
                vec![PairStep::CloseSeat]
            }
            PairEvent::Wanted => self.wanted(),
            PairEvent::Agreed(value) => self.agreed(value),
            PairEvent::Minted(granted) => self.minted(granted),
            PairEvent::SeatTaken(ok) => self.taken(ok),
            PairEvent::SeatEnded(ended) => self.ended(ended),
            PairEvent::RenewDue => match &self.phase {
                Phase::Up(at) => {
                    self.renewing = true;
                    vec![PairStep::Renew(at.clone())]
                }
                _ => Vec::new(),
            },
        }
    }

    fn wanted(&mut self) -> Vec<PairStep> {
        if self.phase != Phase::Idle {
            return Vec::new();
        }
        self.attempts = 0;
        self.open_or_ask()
    }

    fn open_or_ask(&mut self) -> Vec<PairStep> {
        if self.leader {
            self.attempts += 1;
            self.phase = Phase::Minting;
            vec![PairStep::MintOpening]
        } else {
            vec![PairStep::Propose(DatagramPair::Wanted)]
        }
    }

    fn agreed(&mut self, value: DatagramPair) -> Vec<PairStep> {
        match value {
            DatagramPair::Wanted if self.leader && self.phase == Phase::Idle => {
                self.attempts = 0;
                self.open_or_ask()
            }
            DatagramPair::Wanted => Vec::new(),
            DatagramPair::None => {
                let open = !matches!(self.phase, Phase::Idle | Phase::Minting);
                self.phase = Phase::Idle;
                if open {
                    vec![PairStep::CloseSeat]
                } else {
                    Vec::new()
                }
            }
            DatagramPair::Pair { nonce, relay_id } => {
                let coordinates = PairCoordinates { nonce, relay_id };
                let minted = match &self.phase {
                    Phase::Proposed(held) => *held == coordinates,
                    _ => false,
                };
                // A Leader takes only the seat it minted: any other pair it agreed to is stale.
                if self.leader && !minted {
                    return Vec::new();
                }
                let mut steps = Vec::new();
                if matches!(self.phase, Phase::Up(_) | Phase::Taking(_)) {
                    steps.push(PairStep::CloseSeat);
                }
                self.renewing = false;
                self.phase = Phase::Taking(coordinates.clone());
                steps.push(PairStep::TakeSeat {
                    coordinates,
                    minted,
                });
                steps
            }
        }
    }

    fn minted(&mut self, granted: Option<PairCoordinates>) -> Vec<PairStep> {
        if self.phase != Phase::Minting {
            return Vec::new();
        }
        match granted {
            Some(at) => {
                self.phase = Phase::Proposed(at.clone());
                vec![PairStep::Propose(DatagramPair::Pair {
                    nonce: at.nonce,
                    relay_id: at.relay_id,
                })]
            }
            None => {
                self.phase = Phase::Idle;
                vec![PairStep::Propose(DatagramPair::None)]
            }
        }
    }

    fn taken(&mut self, ok: bool) -> Vec<PairStep> {
        let Phase::Taking(at) = &self.phase else {
            return Vec::new();
        };
        if ok {
            self.phase = Phase::Up(at.clone());
            return Vec::new();
        }
        self.phase = Phase::Idle;
        let mut steps = vec![PairStep::CloseSeat];
        steps.extend(self.after_failure());
        steps
    }

    /// Only the Leader tries again, and only so often.
    fn after_failure(&mut self) -> Vec<PairStep> {
        if !self.leader {
            return Vec::new();
        }
        if self.attempts >= PAIR_ATTEMPTS {
            return vec![PairStep::Propose(DatagramPair::None)];
        }
        self.open_or_ask()
    }

    fn ended(&mut self, ended: SeatEnded) -> Vec<PairStep> {
        if !matches!(self.phase, Phase::Up(_)) {
            return Vec::new();
        }
        match ended.next_step(self.renewing) {
            SeatStep::Nothing => {
                self.renewing = false;
                Vec::new()
            }
            SeatStep::RenewNow => self.step(PairEvent::RenewDue),
            SeatStep::GiveUp => {
                self.phase = Phase::Idle;
                let mut steps = vec![PairStep::CloseSeat];
                if self.leader {
                    steps.push(PairStep::Propose(DatagramPair::None));
                }
                steps
            }
        }
    }
}

#[cfg(test)]
#[path = "shell_tests.rs"]
mod tests;
