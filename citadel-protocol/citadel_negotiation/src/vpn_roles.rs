//! A node's VPN roles on one connection, as two capability bits of [`SettingId::VPN`] in its
//! `Hello` (docs/plans/vpn/03-roles-and-capabilities.md §3.1-3.2). Vocabulary: present in every
//! build. A `Hello` that does not list the setting says `off`, and a build without the `vpn`
//! feature never lists it.

use crate::frame::{CapabilityBits, Hello};
use crate::ids::SettingId;

impl CapabilityBits {
    /// Under [`SettingId::VPN`]: forwards VPN-tagged packets between two other nodes (`hop`).
    pub const VPN_RELAY: CapabilityBits = CapabilityBits(1 << 1);
    /// Under [`SettingId::VPN`]: handles VPN packets addressed to it (`exec`).
    pub const VPN_SERVER: CapabilityBits = CapabilityBits(1 << 2);
}

/// What this side offers toward the other on one connection. Neither set is `off`.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Default)]
pub struct VpnRoles {
    pub relay: bool,
    pub server: bool,
}

impl VpnRoles {
    pub const OFF: VpnRoles = VpnRoles {
        relay: false,
        server: false,
    };

    pub fn is_off(self) -> bool {
        self == Self::OFF
    }

    /// The setting's bits. Never `IN_BAND`.
    pub fn bits(self) -> CapabilityBits {
        let relay = if self.relay {
            CapabilityBits::VPN_RELAY.0
        } else {
            0
        };
        let server = if self.server {
            CapabilityBits::VPN_SERVER.0
        } else {
            0
        };
        CapabilityBits(relay | server)
    }

    /// Reads the two bits; any other bit is ignored, so a later bit cannot be misread as a role.
    pub fn from_bits(bits: CapabilityBits) -> Self {
        Self {
            relay: bits.contains(CapabilityBits::VPN_RELAY),
            server: bits.contains(CapabilityBits::VPN_SERVER),
        }
    }
}

impl Hello {
    /// The roles this `Hello` declares. Not listed reads as `off`.
    pub fn vpn_roles(&self) -> VpnRoles {
        self.bits_for(SettingId::VPN)
            .map(VpnRoles::from_bits)
            .unwrap_or(VpnRoles::OFF)
    }

    /// This `Hello` with `roles` declared, replacing any earlier declaration. `off` removes the
    /// setting, so an `off` node's `Hello` is the same as a feature-off build's.
    pub fn with_vpn_roles(mut self, roles: VpnRoles) -> Self {
        self.settings.retain(|(id, _)| *id != SettingId::VPN);
        if !roles.is_off() {
            self.settings.push((SettingId::VPN, roles.bits()));
        }
        self
    }

    /// This `Hello` with `body` as `setting`'s body, replacing any earlier one.
    pub fn with_body(mut self, setting: SettingId, body: Vec<u8>) -> Self {
        let bodies = self.bodies.get_or_insert_with(Vec::new);
        bodies.retain(|(id, _)| *id != setting);
        bodies.push((setting, body));
        self
    }
}
