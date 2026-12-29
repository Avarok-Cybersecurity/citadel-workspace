//! Which address families a direct stage punches (plan 18.4).

use std::time::Duration;

use citadel_types::proto::Family;
use citadel_wire::udp_traversal::udp_hole_puncher::PunchBudget;

use crate::proto::link::LinkManagerMode;
use crate::proto::peer::p2p_move_ipv6::Ipv6Moves;

/// Which address families a direct stage punches.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Families {
    /// IPv6 first, IPv4 beside it once the family policy's head start has passed.
    Both,
    /// IPv6 alone: a direct route moving onto IPv6 (`family_move`).
    Ipv6Only,
    /// IPv4 alone: back to IPv4, or any punch while IPv6 is held.
    Ipv4Only,
}

impl Families {
    /// The punch budget of a stage of `stage` on a node in `mode`.
    pub(crate) fn budget(self, stage: Duration, mode: LinkManagerMode) -> PunchBudget {
        let budget = PunchBudget::within_stage(stage, crate::proto::link::ipv6_head_start(mode));
        match self {
            Families::Both => budget,
            Families::Ipv6Only => budget.only(Family::V6),
            Families::Ipv4Only => budget.only(Family::V4),
        }
    }

    /// These families, with IPv6 left out of a punch of both while the pair holds it back.
    pub(crate) fn narrowed(self, ipv6_held: bool) -> Self {
        match (self, ipv6_held) {
            (Families::Both, true) => Families::Ipv4Only,
            (families, _) => families,
        }
    }

    /// What this punch tries for the pair (plan 18.4): IPv4 alone while IPv6 is held; where its
    /// IPv4 cannot be punched (`DirectVerdict`), IPv6 alone, or `None` while IPv6 is held there:
    /// no family, and the direct stage ends at once rather than punch the route that earned it.
    pub(crate) fn of_pair(self, ipv6: &Ipv6Moves) -> Option<Self> {
        let ipv4_closed = ipv6.direct_planned() && !ipv6.ipv4_punchable();
        let held = ipv6.ipv6_held();
        match (self, ipv4_closed) {
            (Families::Both, true) if held => None,
            (Families::Both, true) => Some(Families::Ipv6Only),
            (families, false) => Some(families.narrowed(held)),
            (families, true) => Some(families),
        }
    }
}
