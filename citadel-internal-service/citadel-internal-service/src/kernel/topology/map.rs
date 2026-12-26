//! The SDK's path and selection words, in the agent's wire types (citadel-internal-service-types
//! topology). Each mapping is total in both directions the wire needs, so a new SDK word fails
//! to compile here rather than reaching the page as something else.

use citadel_internal_service_types::{
    Coordinate, CostClass, NodeIpTranslation, NodeNatClass, NodePortTranslation, PathCategory,
    PathSelection, PathWarning, SelectionReason, TrafficClassReport,
};
use citadel_sdk::prelude::{
    HopCost, IpTranslationClass, NatClass, PortTranslationClass, RankedPath, SelectReason,
    SelectWarning, Selection, TrafficClass,
};

pub(crate) fn category(path: RankedPath) -> PathCategory {
    match path {
        RankedPath::Direct => PathCategory::Direct,
        RankedPath::Volunteer => PathCategory::Volunteer,
        RankedPath::OwnedRelay => PathCategory::OwnedRelay,
        RankedPath::CloudflareTurn => PathCategory::CloudflareTurn,
        RankedPath::ServerRelay => PathCategory::ServerRelay,
    }
}

pub(crate) fn ranked(path: PathCategory) -> RankedPath {
    match path {
        PathCategory::Direct => RankedPath::Direct,
        PathCategory::Volunteer => RankedPath::Volunteer,
        PathCategory::OwnedRelay => RankedPath::OwnedRelay,
        PathCategory::CloudflareTurn => RankedPath::CloudflareTurn,
        PathCategory::ServerRelay => RankedPath::ServerRelay,
    }
}

pub(crate) fn traffic(class: TrafficClassReport) -> TrafficClass {
    match class {
        TrafficClassReport::Reliable => TrafficClass::Reliable,
        TrafficClassReport::Unreliable => TrafficClass::Unreliable,
    }
}

pub(crate) fn traffic_report(class: TrafficClass) -> TrafficClassReport {
    match class {
        TrafficClass::Reliable => TrafficClassReport::Reliable,
        TrafficClass::Unreliable => TrafficClassReport::Unreliable,
    }
}

pub(crate) fn reason(reason: SelectReason) -> SelectionReason {
    match reason {
        SelectReason::Initial => SelectionReason::Initial,
        SelectReason::Failed => SelectionReason::Failed,
        SelectReason::BelowFloor => SelectionReason::BelowFloor,
        SelectReason::Drained(_) => SelectionReason::Drained,
        SelectReason::Upgrade => SelectionReason::Upgrade,
        SelectReason::Pinned => SelectionReason::Pinned,
        SelectReason::Unpinned => SelectionReason::Unpinned,
    }
}

pub(crate) fn warning(warning: SelectWarning) -> PathWarning {
    match warning {
        SelectWarning::PinnedPathFailing => PathWarning::PinnedPathFailing,
        SelectWarning::PinnedPathBelowFloor => PathWarning::PinnedPathBelowFloor,
        SelectWarning::NoWorkingAlternative => PathWarning::NoWorkingAlternative,
        SelectWarning::WaitingForPeer => PathWarning::WaitingForPeer,
    }
}

pub(crate) fn cost_class(cost: HopCost) -> CostClass {
    match cost {
        HopCost::Free => CostClass::Free,
        HopCost::Operated => CostClass::Operated,
        HopCost::ThirdPartyMetered => CostClass::ThirdPartyMetered,
        HopCost::ServerMetered => CostClass::ServerMetered,
    }
}

pub(crate) fn nat(nat: NatClass) -> NodeNatClass {
    NodeNatClass {
        ip_translation: match nat.ip_translation {
            IpTranslationClass::Identity => NodeIpTranslation::Identity,
            IpTranslationClass::Constant => NodeIpTranslation::Constant,
            IpTranslationClass::DeltaIndependentOffset => NodeIpTranslation::DeltaIndependentOffset,
            IpTranslationClass::Unpredictable => NodeIpTranslation::Unpredictable,
        },
        port_translation: match nat.port_translation {
            PortTranslationClass::Identity => NodePortTranslation::Identity,
            PortTranslationClass::DeltaConstantOffset => NodePortTranslation::DeltaConstantOffset,
            PortTranslationClass::DeltaIndependentOffset => {
                NodePortTranslation::DeltaIndependentOffset
            }
            PortTranslationClass::Unpredictable => NodePortTranslation::Unpredictable,
        },
        ipv6_enabled: nat.ipv6_enabled,
    }
}

/// `selection` of `traffic` to the peer at `peer`, through the nodes at `hops`.
pub(crate) fn selection(
    peer_cid: u64,
    peer: Coordinate,
    hops: Vec<Coordinate>,
    traffic: TrafficClass,
    selection: Selection,
) -> PathSelection {
    PathSelection {
        peer_cid,
        peer,
        traffic_class: traffic_report(traffic),
        category: category(selection.path),
        hops,
        pinned: selection.pinned,
        reason: reason(selection.reason),
        warning: selection.warning.map(warning),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_path_category_round_trips() {
        for path in RankedPath::ALL {
            assert_eq!(ranked(category(path)), path);
        }
        for class in [TrafficClass::Reliable, TrafficClass::Unreliable] {
            assert_eq!(traffic(traffic_report(class)), class);
        }
    }

    #[test]
    fn a_drain_s_cause_is_not_sent() {
        use citadel_sdk::prelude::DrainReason;
        assert_eq!(
            reason(SelectReason::Drained(DrainReason::RelayShuttingDown)),
            SelectionReason::Drained
        );
    }
}
