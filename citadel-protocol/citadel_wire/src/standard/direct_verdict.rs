//! Whether a pair can punch a direct route, per address family (plan 18.4): the one rule every
//! plan reads. IPv4 can be punched when at least one end's NAT maps predictably
//! ([`NatType::stun_compatible`]); IPv6 needs no prediction, only an external IPv6 address on
//! each end. A pair has a direct step unless neither family can be punched.

use crate::nat_identification::NatType;

/// What the two ends' NATs allow.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct DirectVerdict {
    pub ipv4: bool,
    /// Both ends found an external IPv6 address.
    pub ipv6: bool,
}

impl DirectVerdict {
    pub fn of(local: &NatType, peer: &NatType) -> Self {
        let external_ipv6 = |nat: &NatType| {
            nat.ip_addr_info()
                .is_some_and(|info| info.external_ipv6.is_some())
        };
        Self {
            ipv4: peer.stun_compatible(local),
            ipv6: external_ipv6(local) && external_ipv6(peer),
        }
    }

    /// No direct route can be punched over either family: the plan has no direct step.
    pub fn direct_impossible(&self) -> bool {
        !self.ipv4 && !self.ipv6
    }
}

#[cfg(test)]
mod tests {
    use super::DirectVerdict;
    use crate::nat_identification::{IpTranslation, NatType, PortTranslation};
    use async_ip::IpAddressInfo;

    fn unpredictable(external_ipv6: Option<&str>) -> NatType {
        NatType {
            ip_translation: IpTranslation::Unpredictable,
            port_translation: PortTranslation::Unpredictable,
            ip_info: Some(IpAddressInfo {
                internal_ip: "10.0.0.2".parse().unwrap(),
                external_ipv6: external_ipv6.map(|ip| ip.parse().unwrap()),
            }),
            is_ipv6_enabled: true,
        }
    }

    /// Two unpredictable IPv4 NATs with IPv6 on both ends keep a direct step, over IPv6.
    /// Control: drop `ipv6` from `direct_impossible` and the first assertion fails.
    #[test]
    fn unpunchable_ipv4_with_ipv6_on_both_ends_keeps_a_direct_step() {
        let a = unpredictable(Some("2001:db8::a"));
        let b = unpredictable(Some("2001:db8::b"));
        let verdict = DirectVerdict::of(&a, &b);
        assert_eq!(
            verdict,
            DirectVerdict {
                ipv4: false,
                ipv6: true
            }
        );
        assert!(!verdict.direct_impossible());
    }

    #[test]
    fn unpunchable_ipv4_without_ipv6_on_both_ends_has_no_direct_step() {
        let a = unpredictable(Some("2001:db8::a"));
        let b = unpredictable(None);
        assert!(DirectVerdict::of(&a, &b).direct_impossible());
        assert!(DirectVerdict::of(&b, &a).direct_impossible());
    }

    #[test]
    fn a_predictable_end_makes_ipv4_punchable() {
        let open = NatType::offline();
        let verdict = DirectVerdict::of(&open, &unpredictable(None));
        assert!(verdict.ipv4 && !verdict.ipv6 && !verdict.direct_impossible());
    }
}
