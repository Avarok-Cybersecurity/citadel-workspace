//! The shape of a [`NatType`] without any address in it, for reporting which NAT pairs a path
//! connects (or fails to connect) without disclosing where either peer is. The classes live in
//! `citadel_types` (one definition for the wire, the protocol and the pure link core).

use super::nat_identification::{IpTranslation, NatType, PortTranslation};
pub use citadel_types::proto::{IpTranslationClass, NatClass, PortTranslationClass};

impl NatType {
    /// This NAT's [`NatClass`]. A NAT nothing measured classifies as unidentified (unpredictable
    /// in both), as [`NatClass`] documents: [`NatType::offline`], which a browser node and a
    /// native node whose start-up identification failed both report, is a stand-in that only
    /// lets a direct path be attempted. Classed as it reads (identity in both) it was shown to the
    /// peer as "no NAT", for a node behind a home router.
    pub fn class(&self) -> NatClass {
        if self.is_stand_in() {
            return NatClass {
                ip_translation: IpTranslationClass::Unpredictable,
                port_translation: PortTranslationClass::Unpredictable,
                ipv6_enabled: self.is_ipv6_enabled,
            };
        }
        NatClass {
            ip_translation: match self.ip_translation {
                IpTranslation::Identity => IpTranslationClass::Identity,
                IpTranslation::Constant { .. } => IpTranslationClass::Constant,
                IpTranslation::DeltaIndependentOffset { .. } => {
                    IpTranslationClass::DeltaIndependentOffset
                }
                IpTranslation::Unpredictable => IpTranslationClass::Unpredictable,
            },
            port_translation: match self.port_translation {
                PortTranslation::Identity => PortTranslationClass::Identity,
                PortTranslation::DeltaConstantOffset { .. } => {
                    PortTranslationClass::DeltaConstantOffset
                }
                PortTranslation::DeltaIndependentOffset { .. } => {
                    PortTranslationClass::DeltaIndependentOffset
                }
                PortTranslation::Unpredictable => PortTranslationClass::Unpredictable,
            },
            ipv6_enabled: self.is_ipv6_enabled,
        }
    }

    /// No translation, at a loopback address: what [`NatType::offline`] says, never what an
    /// identification measures (a host with its own public address reports that address).
    fn is_stand_in(&self) -> bool {
        matches!(
            (&self.ip_translation, &self.port_translation),
            (IpTranslation::Identity, PortTranslation::Identity)
        ) && self
            .ip_info
            .as_ref()
            .is_some_and(|info| info.internal_ip.is_loopback())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::IpAddr;

    #[test]
    fn a_class_carries_the_models_and_no_address() {
        let nat = NatType {
            ip_translation: IpTranslation::Constant {
                external: IpAddr::from([203, 0, 113, 9]),
            },
            port_translation: PortTranslation::DeltaConstantOffset { delta: 2 },
            ip_info: None,
            is_ipv6_enabled: true,
        };
        assert_eq!(
            nat.class(),
            NatClass {
                ip_translation: IpTranslationClass::Constant,
                port_translation: PortTranslationClass::DeltaConstantOffset,
                ipv6_enabled: true,
            }
        );
        assert!(!format!("{:?}", nat.class()).contains("203.0.113.9"));
        let public = NatType {
            ip_translation: IpTranslation::Identity,
            port_translation: PortTranslation::Identity,
            ip_info: Some(async_ip::IpAddressInfo {
                internal_ip: IpAddr::from([198, 51, 100, 7]),
                external_ipv6: None,
            }),
            is_ipv6_enabled: false,
        };
        assert_eq!(public.class().ip_translation, IpTranslationClass::Identity);
        assert_eq!(
            public.class().port_translation,
            PortTranslationClass::Identity
        );
        let stand_in = NatType::offline().class();
        assert_eq!(
            stand_in.ip_translation,
            IpTranslationClass::Unpredictable,
            "the stand-in is not \"no NAT\""
        );
        assert_eq!(
            stand_in.port_translation,
            PortTranslationClass::Unpredictable
        );
        let unknown = NatType::default().class();
        assert_eq!(unknown.ip_translation, IpTranslationClass::Unpredictable);
        assert_eq!(
            unknown.port_translation,
            PortTranslationClass::Unpredictable
        );
    }
}
