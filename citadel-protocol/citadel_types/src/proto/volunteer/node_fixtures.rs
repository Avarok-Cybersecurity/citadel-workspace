//! Three nodes and their views of each other, for [`VolunteerNode`]'s tests.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::time::Duration;

use bytes::Bytes;

use super::*;
use crate::proto::{PathClass, PathClasses};

pub(super) const MS: fn(u64) -> Duration = Duration::from_millis;
pub(super) const A: u64 = 1;
pub(super) const B: u64 = 2;
pub(super) const C: u64 = 3;

#[derive(Clone, Default)]
pub(super) struct Link(pub(super) Rc<RefCell<Vec<Bytes>>>);

impl Leg for Link {
    fn backlog(&self) -> (usize, usize) {
        (0, 4096)
    }
    fn send(&self, frame: Bytes) -> bool {
        self.0.borrow_mut().push(frame);
        true
    }
}

/// One node's view of its peers: a fixture, not a stand-in for I/O.
#[derive(Clone)]
pub(super) struct Dir {
    pub(super) old: HashSet<u64>,
    pub(super) before_vpn_tag: HashSet<u64>,
    pub(super) direct: HashSet<u64>,
    pub(super) outside: HashSet<u64>,
    pub(super) datagram: usize,
}

impl Dir {
    pub(super) fn all_direct() -> Self {
        Self {
            old: HashSet::new(),
            before_vpn_tag: HashSet::new(),
            direct: [A, B, C].into(),
            outside: HashSet::new(),
            datagram: 1252,
        }
    }
}

impl PeerDirectory for Dir {
    fn at_gate(&self, peer: u64) -> bool {
        !self.old.contains(&peer)
    }
    fn at_vpn_tag(&self, peer: u64) -> bool {
        !self.old.contains(&peer) && !self.before_vpn_tag.contains(&peer)
    }
    fn leg(&self, peer: u64) -> LegState {
        match self.direct.contains(&peer) {
            true => LegState::Direct,
            false => LegState::NotDirect,
        }
    }
    fn leg_datagram(&self, peer: u64) -> Option<usize> {
        self.direct.contains(&peer).then_some(self.datagram)
    }
    fn rtt(&self, _: u64) -> Option<Duration> {
        Some(MS(30))
    }
    fn in_scope(&self, peer: u64, _: &RelayScope) -> bool {
        !self.outside.contains(&peer)
    }
    fn live(&self, _: u64) -> bool {
        true
    }
}

pub(super) fn settings(volunteer: bool) -> NodeSettings {
    NodeSettings {
        volunteer: match volunteer {
            true => VolunteerRelayConfig::CONSERVATIVE,
            false => VolunteerRelayConfig::DISABLED,
        },
        use_policy: PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
        relay_only: false,
    }
}

pub(super) struct World {
    pub(super) nodes: HashMap<u64, VolunteerNode<Link>>,
    pub(super) dirs: HashMap<u64, Dir>,
    pub(super) accepted: Vec<AcceptedTunnel>,
    pub(super) ready: Vec<ReadyTunnel>,
    pub(super) failed: Vec<u64>,
    pub(super) events: Vec<(u64, VolunteerEvent)>,
    pub(super) ended: Vec<(u64, TunnelEnd)>,
}

pub(super) fn world() -> World {
    let mut nodes = HashMap::new();
    nodes.insert(A, VolunteerNode::new(settings(false), MS(0)));
    nodes.insert(B, VolunteerNode::new(settings(true), MS(0)));
    nodes.insert(C, VolunteerNode::new(settings(false), MS(0)));
    let dirs = [A, B, C]
        .into_iter()
        .map(|n| (n, Dir::all_direct()))
        .collect();
    World {
        nodes,
        dirs,
        accepted: vec![],
        ready: vec![],
        failed: vec![],
        events: vec![],
        ended: vec![],
    }
}

impl World {
    /// Delivers `step`'s messages from `from`, and everything they cause, delays ignored.
    pub(super) fn run(&mut self, from: u64, step: NodeStep) {
        self.absorb(from, &step);
        let mut queue: Vec<(u64, Outbound)> = step.out.into_iter().map(|o| (from, o)).collect();
        queue.reverse();
        while let Some((sender, o)) = queue.pop() {
            let dir = self.dirs[&o.to].clone();
            let node = self.nodes.get_mut(&o.to).unwrap();
            let next = node.on_message(&dir, sender, o.msg, 0, MS(5));
            self.absorb(o.to, &next);
            let mut more: Vec<_> = next.out.into_iter().map(|m| (o.to, m)).collect();
            more.reverse();
            queue.extend(more);
        }
    }

    fn absorb(&mut self, at: u64, step: &NodeStep) {
        self.accepted.extend(step.accepted.iter().copied());
        self.ready.extend(step.ready.iter().copied());
        self.failed.extend(step.failed.iter().copied());
        self.events
            .extend(step.events.iter().cloned().map(|e| (at, e)));
        self.ended.extend(step.ended.iter().map(|e| (at, *e)));
    }

    pub(super) fn attempt(&mut self) {
        let classes = PathClasses::of(&[PathClass::Control, PathClass::File]);
        let dir = self.dirs[&A].clone();
        let step = self
            .nodes
            .get_mut(&A)
            .unwrap()
            .attempt(&dir, wish(classes, [8; 32]), MS(0));
        self.run(A, step.unwrap());
    }
}

pub(super) fn wish(classes: PathClasses, nonce: RelayNonce) -> TunnelWish {
    TunnelWish {
        target: C,
        forwarder: B,
        classes,
        est_kbps: 400,
        nonce,
    }
}

pub(super) fn refusal_at_b(w: &World) -> VolunteerRefusal {
    match w.events.as_slice() {
        [(B, VolunteerEvent::Refused { reason, .. })] => *reason,
        other => panic!("{other:?}"),
    }
}
