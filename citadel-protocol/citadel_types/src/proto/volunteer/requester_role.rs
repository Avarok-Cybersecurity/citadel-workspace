//! The requester's half of tunnel setup (VOLUNTEER-RELAY.md §2.3 steps 1, 2 and 6). One attempt
//! sends the intent to the target and the request to the volunteer, under the requester's own
//! attempt limits; it ends with the volunteer's `TunnelReady`, its `Unavailable`, or
//! [`ATTEMPT_TIMEOUT`]. Answers are taken only from the volunteer the request went to.

use std::collections::HashMap;
use std::time::Duration;

use super::{AttemptLimiter, Outbound, PeerRelayUse, RelayNonce, RttBucket, VolunteerControl};
use crate::proto::PathClasses;

pub const ATTEMPT_TIMEOUT: Duration = Duration::from_secs(15);

/// One attempt to ask for.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct AttemptAsk<'a> {
    pub target: u64,
    pub forwarder: u64,
    pub classes: PathClasses,
    pub est_kbps: u32,
    pub nonce: RelayNonce,
    pub policy: &'a PeerRelayUse,
    pub relay_only: bool,
    pub all_at_version: bool,
}

/// Why no attempt was started. Local only.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum AttemptRefusal {
    BelowVersion,
    RelayOnly,
    NotPermitted,
    SameNode,
    Limited,
}

/// A tunnel the volunteer reported ready.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct ReadyTunnel {
    pub target: u64,
    pub forwarder: u64,
    pub tid: u32,
    pub peer_rtt: Option<RttBucket>,
    pub mtu: u16,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
struct Attempt {
    target: u64,
    forwarder: u64,
    at: Duration,
}

#[derive(Clone, Debug, Default)]
pub struct RequesterRole {
    limiter: AttemptLimiter,
    attempts: HashMap<u64, Attempt>,
    next_id: u64,
}

impl RequesterRole {
    /// Starts an attempt: the intent for the target and the request for the volunteer.
    pub fn start(
        &mut self,
        ask: AttemptAsk<'_>,
        now: Duration,
    ) -> Result<[Outbound; 2], AttemptRefusal> {
        if !ask.all_at_version {
            return Err(AttemptRefusal::BelowVersion);
        }
        if ask.relay_only {
            return Err(AttemptRefusal::RelayOnly);
        }
        if *ask.policy == PeerRelayUse::Never {
            return Err(AttemptRefusal::NotPermitted);
        }
        if ask.forwarder == ask.target {
            return Err(AttemptRefusal::SameNode);
        }
        if !self.limiter.begin(ask.target, now) {
            return Err(AttemptRefusal::Limited);
        }
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1);
        self.attempts.insert(
            id,
            Attempt {
                target: ask.target,
                forwarder: ask.forwarder,
                at: now,
            },
        );
        let intent = VolunteerControl::RelayIntent {
            attempt_id: id,
            forwarder: ask.forwarder,
            nonce: ask.nonce,
        };
        let request = VolunteerControl::TunnelRequest {
            req_id: id,
            target: ask.target,
            classes: ask.classes,
            est_kbps: ask.est_kbps,
            nonce: ask.nonce,
        };
        Ok([
            Outbound::now(ask.target, intent),
            Outbound::now(ask.forwarder, request),
        ])
    }

    pub fn on_ready(
        &mut self,
        from: u64,
        req_id: u64,
        tid: u32,
        peer_rtt: Option<RttBucket>,
        mtu: u16,
    ) -> Option<ReadyTunnel> {
        let a = self.take_from(from, req_id)?;
        Some(ReadyTunnel {
            target: a.target,
            forwarder: a.forwarder,
            tid,
            peer_rtt,
            mtu,
        })
    }

    /// The volunteer answered `Unavailable`: the target this attempt was for.
    pub fn on_unavailable(&mut self, from: u64, req_id: u64) -> Option<u64> {
        self.take_from(from, req_id).map(|a| a.target)
    }

    /// Ends every attempt unanswered for [`ATTEMPT_TIMEOUT`], returning their targets.
    pub fn expire(&mut self, now: Duration) -> Vec<u64> {
        let late: Vec<u64> = self
            .attempts
            .iter()
            .filter(|(_, a)| now.saturating_sub(a.at) >= ATTEMPT_TIMEOUT)
            .map(|(id, _)| *id)
            .collect();
        late.into_iter()
            .filter_map(|id| self.attempts.remove(&id))
            .map(|a| {
                self.limiter.finish(a.target);
                a.target
            })
            .collect()
    }

    fn take_from(&mut self, from: u64, req_id: u64) -> Option<Attempt> {
        let a = match self.attempts.get(&req_id) {
            Some(a) if a.forwarder == from => self.attempts.remove(&req_id)?,
            _ => return None,
        };
        self.limiter.finish(a.target);
        Some(a)
    }
}
