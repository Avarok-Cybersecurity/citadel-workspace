//! A server that misrelays a P2P resume (reattach v3, P2P.md §6.3, §8), as a malicious relay
//! could: every step is sealed under the pair's own ratchet, so all it can do is replay, alter,
//! reflect or divert what it relays. It does that here once per resume, beside relaying the
//! genuine step, and records what the node it misrelayed to answered (the answer goes no
//! further), so a test can see each copy refused while the genuine resume still lands.
//!
//! A redirect holds back the resumer's confirmation to the node it redirects to until the copy
//! has gone, so that node still holds its link parked when the copy arrives, whichever of the
//! resumer's links presents first.

use super::lock;
use crate::proto::link::reattach::v3::answer::ResumeAnswer;
use crate::proto::link::reattach::v3::frame::decode_answer;
use crate::proto::peer::p2p_resume_step::P2pResumeStep;
use crate::proto::peer::peer_layer::{PeerConnectionType, PeerSignal};
use crate::proto::remote::Ticket;
use crate::proto::session_resume::random_bytes;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

/// What the server does with a resume, beside relaying it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Misrelay {
    /// The peer is sent a copy of the proof with one byte changed, ahead of the genuine one.
    Alter,
    /// The peer is sent the proof again while its answer to the genuine one is on its way back.
    Replay,
    /// The resuming end is sent its own proof back, as if from its peer.
    Reflect,
    /// The peer is sent the proof as if another account, `as_from`, had presented it.
    Divert { as_from: u64 },
    /// `to`, which holds a parked link with the resumer too, is sent the proof the resumer
    /// presents to another peer, as the resumer's.
    Redirect { to: u64 },
    /// The resumer's confirmation is never relayed: the peer answered a resume that is never
    /// confirmed.
    LoseConfirm,
}

/// What the server does about one step, beside relaying it.
pub(crate) struct Relay {
    /// Copies, and released steps, each to the account it names, on the ticket it names.
    pub(crate) sends: Vec<(u64, Ticket, PeerSignal)>,
    /// The step is held back (released later among `sends`), not relayed now.
    pub(crate) withhold: bool,
}

/// What a node answered to a copy the server sent it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MisrelayAnswer {
    Resumed,
    Refused,
}

struct Armed {
    how: Misrelay,
    /// The genuine proof, once relayed.
    present: Option<Vec<u8>>,
    done: bool,
    /// A redirect's held-back confirmation, with its ticket.
    withheld: Option<(Ticket, PeerSignal)>,
}

static ARMED: OnceLock<Mutex<HashMap<u64, Armed>>> = OnceLock::new();
static INJECTED: OnceLock<Mutex<HashMap<Ticket, (u64, Misrelay)>>> = OnceLock::new();
static ANSWERS: OnceLock<Mutex<Vec<(u64, Misrelay, MisrelayAnswer)>>> = OnceLock::new();

/// The next resume `resumer` presents is misrelayed `how`.
pub fn misrelay_p2p_resume(resumer: u64, how: Misrelay) {
    let armed = Armed {
        how,
        present: None,
        done: false,
        withheld: None,
    };
    let _ = lock(&ARMED, HashMap::new).insert(resumer, armed);
}

/// What was answered to each copy misrelayed for `resumer`'s resume, so far.
pub fn misrelay_answers(resumer: u64) -> Vec<(Misrelay, MisrelayAnswer)> {
    lock(&ANSWERS, Vec::new)
        .iter()
        .filter(|(of, ..)| *of == resumer)
        .map(|(_, how, answer)| (*how, *answer))
        .collect()
}

/// Called by a server about to relay `step` from `from` to `to` on `ticket`: what it misrelays
/// beside it, and whether it holds the step back.
pub(crate) fn before_relay((from, to): (u64, u64), step: &P2pResumeStep, ticket: Ticket) -> Relay {
    let mut armed = lock(&ARMED, HashMap::new);
    let mut released = None;
    let (resumer, how, (as_from, target), copy) = match step {
        P2pResumeStep::Present(_)
            if armed
                .get(&from)
                .is_some_and(|entry| !entry.done && entry.how == (Misrelay::Redirect { to })) =>
        {
            return Relay::none();
        }
        P2pResumeStep::Present(proof) => {
            let Some(entry) = armed.get_mut(&from).filter(|entry| !entry.done) else {
                return Relay::none();
            };
            entry.present = Some(proof.clone());
            entry.done = !matches!(entry.how, Misrelay::Replay | Misrelay::LoseConfirm);
            let how = entry.how;
            match how {
                Misrelay::Alter => (from, how, (from, to), altered(proof)),
                Misrelay::Reflect => (from, how, (to, from), proof.clone()),
                Misrelay::Divert { as_from } => (from, how, (as_from, to), proof.clone()),
                Misrelay::Redirect { to: third } => {
                    released = entry.withheld.take();
                    (from, how, (from, third), proof.clone())
                }
                Misrelay::Replay | Misrelay::LoseConfirm => return Relay::none(),
            }
        }
        // The peer's genuine answer is on its way back: the proof goes to it once more.
        P2pResumeStep::Answer(_) => {
            let Some(entry) = armed
                .get_mut(&to)
                .filter(|entry| !entry.done && entry.how == Misrelay::Replay)
            else {
                return Relay::none();
            };
            let Some(proof) = entry.present.clone() else {
                return Relay::none();
            };
            entry.done = true;
            (to, Misrelay::Replay, (to, from), proof)
        }
        P2pResumeStep::Confirm(_)
            if armed
                .get(&from)
                .is_some_and(|entry| !entry.done && entry.how == Misrelay::LoseConfirm) =>
        {
            if let Some(entry) = armed.get_mut(&from) {
                entry.done = true;
            }
            return Relay {
                sends: Vec::new(),
                withhold: true,
            };
        }
        P2pResumeStep::Confirm(_) => {
            let Some(entry) = armed
                .get_mut(&from)
                .filter(|entry| !entry.done && entry.how == (Misrelay::Redirect { to }))
            else {
                return Relay::none();
            };
            let signal = PeerSignal::P2pResume {
                peer_conn_type: PeerConnectionType::LocalGroupPeer {
                    session_cid: from,
                    peer_cid: to,
                },
                step: step.clone(),
            };
            entry.withheld = Some((ticket, signal));
            return Relay {
                sends: Vec::new(),
                withhold: true,
            };
        }
    };
    drop(armed);
    let ticket = Ticket(u128::from_be_bytes(random_bytes()));
    let _ = lock(&INJECTED, HashMap::new).insert(ticket, (resumer, how));
    let signal = PeerSignal::P2pResume {
        peer_conn_type: PeerConnectionType::LocalGroupPeer {
            session_cid: as_from,
            peer_cid: target,
        },
        step: P2pResumeStep::Present(copy),
    };
    let mut sends = vec![(target, ticket, signal)];
    sends.extend(released.map(|(ticket, signal)| (target, ticket, signal)));
    Relay {
        sends,
        withhold: false,
    }
}

impl Relay {
    fn none() -> Self {
        Self {
            sends: Vec::new(),
            withhold: false,
        }
    }
}

/// Called by a server relaying an answer on `ticket`: `true` when it answers a misrelayed copy,
/// which is recorded and relayed no further.
pub(crate) fn swallow_answer(ticket: Ticket, answer: &[u8]) -> bool {
    let Some((resumer, how)) = lock(&INJECTED, HashMap::new).remove(&ticket) else {
        return false;
    };
    let answered = match decode_answer(answer) {
        Ok(ResumeAnswer::Resumed(_)) => MisrelayAnswer::Resumed,
        _ => MisrelayAnswer::Refused,
    };
    lock(&ANSWERS, Vec::new).push((resumer, how, answered));
    true
}

/// One byte of the proof's tail (its signature) changed.
fn altered(proof: &[u8]) -> Vec<u8> {
    let mut copy = proof.to_vec();
    if let Some(last) = copy.last_mut() {
        *last ^= 1;
    }
    copy
}
