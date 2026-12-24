//! IPv6 is an upgrade to IPv4 (plan 18): one named policy for every connection a node makes.
//! Establish on whatever answers first, IPv6 given a head start and never waited on; then move
//! onto IPv6 when it measures no worse, go back when it turns clearly worse, and try again from
//! the heal and supervisor loop. Hole punching tries IPv6 first, IPv4 beside it.

use crate::preference::{BarsError, PreferenceBars};
use std::net::SocketAddr;
use std::time::Duration;

/// An address family.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum Family {
    V4,
    V6,
}

impl Family {
    /// An IPv4-mapped IPv6 address travels over IPv4, so it is IPv4.
    pub fn of(addr: &SocketAddr) -> Self {
        match addr {
            SocketAddr::V4(_) => Family::V4,
            SocketAddr::V6(v6) if v6.ip().to_ipv4_mapped().is_some() => Family::V4,
            SocketAddr::V6(_) => Family::V6,
        }
    }
}

/// Whether a family move waits while a call holds the route (plan 18.4).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum DuringCall {
    /// The move waits until the call ends: a route move interrupts media for a moment.
    Wait,
    /// The move runs whatever holds the route.
    Move,
}

/// Every bound of the IPv6 upgrade. No field has a default (PCND).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct FamilyPolicy {
    /// IPv6 dials and punches first; IPv4 joins after this, or at once when IPv6 fails.
    pub ipv6_head_start: Duration,
    /// When a link on IPv4 moves to IPv6, and when it goes back.
    pub bars: PreferenceBars,
    /// How often a link on IPv4 with an IPv6 candidate samples it.
    pub sample_every: Duration,
    /// How long one sample of the candidate is waited for.
    pub probe_timeout: Duration,
    pub during_call: DuringCall,
}

/// Why a family policy was refused.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum FamilyPolicyError {
    Bars(BarsError),
    /// A zero period or timeout: the upgrade would spin, or never wait for an answer.
    ZeroSpan(&'static str),
    /// A head start as long as a sample's timeout: an IPv6 path that never answers would delay
    /// every dial by a whole probe.
    HeadStartNotBelowProbe,
}

impl FamilyPolicy {
    pub fn validate(&self) -> Result<(), FamilyPolicyError> {
        self.bars.validate().map_err(FamilyPolicyError::Bars)?;
        for (span, name) in [
            (self.ipv6_head_start, "ipv6_head_start"),
            (self.sample_every, "sample_every"),
            (self.probe_timeout, "probe_timeout"),
        ] {
            if span.is_zero() {
                return Err(FamilyPolicyError::ZeroSpan(name));
            }
        }
        if self.ipv6_head_start >= self.probe_timeout {
            return Err(FamilyPolicyError::HeadStartNotBelowProbe);
        }
        Ok(())
    }

    /// The order to try `addrs` in: IPv6 first, each family in the order given. The second
    /// family starts `ipv6_head_start` after the first (`start_after`).
    pub fn order(&self, addrs: &[SocketAddr]) -> Vec<SocketAddr> {
        let (mut v6, v4): (Vec<_>, Vec<_>) = addrs
            .iter()
            .copied()
            .partition(|addr| Family::of(addr) == Family::V6);
        v6.extend(v4);
        v6
    }

    /// How long a dial or punch of `family` waits before it starts, when the other family is
    /// tried beside it: IPv6 never waits; IPv4 waits out the head start only if IPv6 is tried.
    pub fn start_after(&self, family: Family, ipv6_tried: bool) -> Duration {
        match (family, ipv6_tried) {
            (Family::V4, true) => self.ipv6_head_start,
            _ => Duration::ZERO,
        }
    }

    /// The IPv6 candidate a link on `current` may move to, among the peer's or server's `addrs`:
    /// none when it is on IPv6 already.
    pub fn upgrade_candidate(
        &self,
        current: &SocketAddr,
        addrs: &[SocketAddr],
    ) -> Option<SocketAddr> {
        if Family::of(current) == Family::V6 {
            return None;
        }
        addrs
            .iter()
            .copied()
            .find(|addr| Family::of(addr) == Family::V6)
    }

    /// Whether a move may run now, with `call_holds_route` saying whether a call holds it.
    pub fn may_move(&self, call_holds_route: bool) -> bool {
        !(call_holds_route && self.during_call == DuringCall::Wait)
    }
}

#[cfg(test)]
#[path = "family_tests.rs"]
mod tests;
