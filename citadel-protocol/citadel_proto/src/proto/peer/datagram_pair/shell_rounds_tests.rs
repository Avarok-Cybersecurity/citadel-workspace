//! The shell against the real negotiator, one frame at a time: rounds that overlap.

use super::*;
use citadel_negotiation::{
    Command, Envelope, Input, Millis, NegotiationPolicy, Negotiator, NegotiatorConfig, PeerSupport,
};
use std::collections::VecDeque;
use std::time::Duration;

const NOW: Millis = Millis(0);

/// One end: its negotiator, its shell, the frames it sent and the steps left to its driver.
struct End {
    negotiator: Negotiator<DatagramPair>,
    shell: PairShell,
    sent: VecDeque<Envelope>,
    asked: Vec<PairStep>,
}

impl End {
    fn new(local: u64, peer: u64) -> Self {
        let config = NegotiatorConfig {
            local,
            peer,
            initial: DatagramPair::None,
            minimum: DatagramPair::None,
            bound: (),
            support: PeerSupport::InBand,
            // The clock never moves here, so no deadline passes.
            policy: NegotiationPolicy {
                proposal_deadline: Duration::from_secs(1),
                apply_deadline: Duration::from_secs(1),
                max_apply_attempts: 1,
                udp_retire_grace: None,
            },
        };
        Self {
            negotiator: Negotiator::new(config).unwrap(),
            shell: PairShell::new(local < peer),
            sent: VecDeque::new(),
            asked: Vec::new(),
        }
    }

    fn input(&mut self, input: Input<DatagramPair>) {
        for command in self.negotiator.step(NOW, input) {
            match command {
                Command::Send(envelope) => self.sent.push_back(envelope),
                Command::ApplyLocal { epoch, .. } => self.input(Input::LocalOutcome {
                    epoch,
                    result: Ok(()),
                }),
                Command::Report(event) => {
                    if let Some(event) = PairEvent::of(event.state) {
                        self.event(event);
                    }
                }
                Command::Drop { reason, .. } => panic!("dropped: {reason:?}"),
                Command::ApplyKeyEpoch { .. } | Command::RaiseFloor { .. } => {}
            }
        }
    }

    fn event(&mut self, event: PairEvent) {
        for step in self.shell.step(event) {
            match step {
                PairStep::Propose(value) => self.input(Input::Request(value)),
                step => self.asked.push(step),
            }
        }
    }
}

/// Hands every frame over, until neither end has one left.
fn settle(a: &mut End, b: &mut End) {
    while !(a.sent.is_empty() && b.sent.is_empty()) {
        while let Some(frame) = a.sent.pop_front() {
            b.input(Input::Recv(frame));
        }
        while let Some(frame) = b.sent.pop_front() {
            a.input(Input::Recv(frame));
        }
    }
}

fn seat() -> PairCoordinates {
    PairCoordinates {
        nonce: "a".repeat(32),
        relay_id: "turn1".into(),
    }
}

fn take(minted: bool) -> PairStep {
    PairStep::TakeSeat {
        coordinates: seat(),
        minted,
    }
}

#[test]
fn a_pair_minted_while_the_losers_want_is_open_is_agreed_after_it() {
    let (mut leader, mut loser) = (End::new(1, 2), End::new(2, 1));
    loser.event(PairEvent::Wanted);
    leader.input(Input::Recv(loser.sent.pop_front().unwrap()));
    // The Loser has not answered yet, so its round is open while the Leader mints.
    leader.event(PairEvent::Wanted);
    leader.event(PairEvent::Minted(Some(seat())));
    settle(&mut leader, &mut loser);
    assert_eq!(leader.asked, vec![PairStep::MintOpening, take(true)]);
    assert_eq!(loser.asked, vec![take(false)]);
}

#[test]
fn a_pair_that_crosses_the_losers_want_is_agreed_once() {
    let (mut leader, mut loser) = (End::new(1, 2), End::new(2, 1));
    leader.event(PairEvent::Wanted);
    leader.event(PairEvent::Minted(Some(seat())));
    loser.event(PairEvent::Wanted);
    settle(&mut leader, &mut loser);
    assert_eq!(leader.asked, vec![PairStep::MintOpening, take(true)]);
    assert_eq!(loser.asked, vec![take(false)]);
}

#[test]
fn a_held_seat_ends_with_the_connections_negotiation() {
    let mut leader = PairShell::new(true);
    leader.step(PairEvent::Wanted);
    leader.step(PairEvent::Minted(Some(seat())));
    assert_eq!(leader.step(PairEvent::Busy), vec![]);
    assert_eq!(leader.step(PairEvent::Dropped), vec![PairStep::CloseSeat]);
    assert_eq!(leader.step(PairEvent::Agreed(DatagramPair::Wanted)), vec![]);
}
