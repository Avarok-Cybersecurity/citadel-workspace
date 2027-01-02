//! Lending this computer's line to others (docs/plans/vpn/07-exit.md §7.13): what an agent
//! without privilege asks of the helper, and the reasons it hears. A connection of its own: the
//! exit lasts as long as it does, beside whatever tunnel this computer uses itself.

use citadel_vpn::{ExitRules, IpNet};
use serde::{Deserialize, Serialize};

/// The most networks of its own a caller may name.
pub const MAX_OWN: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ShareAsk {
    /// Whether this computer could lend its line now. Changes nothing.
    Can,
    On(ShareOn),
    /// The computer's own networks as they are now, instead of those given with `On`.
    Networks {
        own: Vec<IpNet>,
    },
    Off,
}

/// Values only: the helper names the device and the uplink and writes the rules itself.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShareOn {
    pub mtu: u16,
    pub rules: ExitRules,
    /// Networks nobody may reach through this computer, beside the private ones and those the
    /// helper reads itself: the address it is seen at outside, the networks its provider gave it.
    pub own: Vec<IpNet>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ShareSays {
    /// To `Can`: it could.
    Can,
    /// The exit is there; the device's descriptor travels with this message.
    On {
        device: String,
    },
    /// To `Networks`.
    Heard,
    Off,
    /// To any of them, or unasked: nothing is lent (any more), and why.
    Not(CannotShare),
}

/// Why this computer does not lend its line.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CannotShare {
    /// Only Linux can.
    NotOnThisSystem,
    /// No helper takes this agent's word: it was not installed by the package.
    NotInstalledThisWay,
    /// The helper speaks another version.
    NeedsUpdate,
    /// No administrator has allowed this person.
    NotAllowed,
    /// Another person of this computer has the VPN on.
    AnotherPersons,
    /// This computer lends its line already.
    AlreadyShared,
    /// No way to the internet over IPv4.
    NoUplink,
    /// The computer's own firewall drops what is forwarded.
    FirewallForbids,
    /// The clients' addresses are used by a network this computer is on, or by its own VPN.
    Overlap,
    /// A value the helper does not take.
    Refused(ShareFault),
    /// The network could not be changed, or was changed by somebody else. All is put back.
    Failed,
    /// Something of an earlier exit could not be put back yet.
    Unrestored,
    /// The connection to the helper was lost, and the exit with it.
    HelperGone,
}

/// Which value.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ShareFault {
    /// The clients' addresses: a private IPv4 network from /16 to /29.
    Pool,
    /// IPv6 is not lent.
    Ipv6,
    /// One to four, public.
    Resolvers,
    Mtu,
    Limits,
    Ports,
    /// Too many own networks.
    Own,
    /// The computer's surroundings must be blocked.
    PrivateDestinations,
}
