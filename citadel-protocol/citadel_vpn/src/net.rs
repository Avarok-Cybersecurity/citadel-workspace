//! An IP network: an address and a prefix length, checked on construction and on the way in.

use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// `addr/prefix`, with the host bits zero. A value read from the wire holds the same bounds as
/// one built with [`IpNet::new`].
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "(IpAddr, u8)", into = "(IpAddr, u8)")]
pub struct IpNet {
    addr: IpAddr,
    prefix: u8,
}

/// Why an [`IpNet`] was refused.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum IpNetError {
    PrefixTooLong { prefix: u8, most: u8 },
    HostBitsSet,
}

impl std::fmt::Display for IpNetError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::PrefixTooLong { prefix, most } => {
                write!(f, "a prefix of {prefix} is longer than {most}")
            }
            Self::HostBitsSet => write!(f, "the address has bits set past its prefix"),
        }
    }
}

pub(crate) const fn width(addr: &IpAddr) -> u8 {
    match addr {
        IpAddr::V4(_) => 32,
        IpAddr::V6(_) => 128,
    }
}

fn bits(addr: &IpAddr) -> u128 {
    match addr {
        IpAddr::V4(a) => u32::from(*a) as u128,
        IpAddr::V6(a) => u128::from(*a),
    }
}

fn host_mask(prefix: u8, width: u8) -> u128 {
    let host = (width - prefix) as u32;
    match host {
        0 => 0,
        128 => u128::MAX,
        n => (1u128 << n) - 1,
    }
}

impl IpNet {
    pub fn new(addr: IpAddr, prefix: u8) -> Result<Self, IpNetError> {
        let most = width(&addr);
        if prefix > most {
            return Err(IpNetError::PrefixTooLong { prefix, most });
        }
        if bits(&addr) & host_mask(prefix, most) != 0 {
            return Err(IpNetError::HostBitsSet);
        }
        Ok(Self { addr, prefix })
    }

    /// The network of `addr/prefix` for a prefix already checked against `addr`'s family
    /// ([`crate::IfAddr::network`]): the host bits are cleared.
    pub(crate) fn masked(addr: IpAddr, prefix: u8) -> Self {
        let keep = !host_mask(prefix, width(&addr));
        let addr = match addr {
            IpAddr::V4(_) => IpAddr::V4(Ipv4Addr::from((bits(&addr) & keep) as u32)),
            IpAddr::V6(_) => IpAddr::V6(Ipv6Addr::from(bits(&addr) & keep)),
        };
        Self { addr, prefix }
    }

    /// The network of one address.
    pub fn host(addr: IpAddr) -> Self {
        Self {
            prefix: width(&addr),
            addr,
        }
    }

    pub fn addr(&self) -> IpAddr {
        self.addr
    }

    pub fn prefix(&self) -> u8 {
        self.prefix
    }

    /// Whether `ip` lies in this network. An address of the other family never does.
    pub fn contains(&self, ip: IpAddr) -> bool {
        if width(&ip) != width(&self.addr) {
            return false;
        }
        let mask = !host_mask(self.prefix, width(&self.addr));
        bits(&ip) & mask == bits(&self.addr) & mask
    }

    /// Whether the two networks share any address.
    pub fn overlaps(&self, other: &IpNet) -> bool {
        self.contains(other.addr) || other.contains(self.addr)
    }

    /// Whether every address of `other` lies in this network.
    pub fn covers(&self, other: &IpNet) -> bool {
        self.prefix <= other.prefix && self.contains(other.addr)
    }

    /// The two networks one bit longer that make this one up; a single address is itself.
    pub fn halves(&self) -> Vec<IpNet> {
        let width = width(&self.addr);
        if self.prefix == width {
            return vec![*self];
        }
        let prefix = self.prefix + 1;
        let upper = bits(&self.addr) | 1u128 << (width - prefix);
        let upper = match self.addr {
            IpAddr::V4(_) => IpAddr::V4(Ipv4Addr::from(upper as u32)),
            IpAddr::V6(_) => IpAddr::V6(Ipv6Addr::from(upper)),
        };
        [self.addr, upper]
            .map(|addr| IpNet { addr, prefix })
            .to_vec()
    }

    /// The `n`th address of a v4 network, if it is inside it.
    pub fn v4_host(&self, n: u32) -> Option<Ipv4Addr> {
        let IpAddr::V4(base) = self.addr else {
            return None;
        };
        let ip = Ipv4Addr::from(u32::from(base).checked_add(n)?);
        self.contains(IpAddr::V4(ip)).then_some(ip)
    }

    /// The address of a v6 /64 whose last 64 bits are `interface` (an account id, 07 §7.3).
    pub fn v6_with_interface(&self, interface: u64) -> Option<Ipv6Addr> {
        let IpAddr::V6(base) = self.addr else {
            return None;
        };
        (self.prefix == 64).then(|| Ipv6Addr::from(u128::from(base) | interface as u128))
    }
}

impl TryFrom<(IpAddr, u8)> for IpNet {
    type Error = IpNetError;
    fn try_from((addr, prefix): (IpAddr, u8)) -> Result<Self, Self::Error> {
        Self::new(addr, prefix)
    }
}

impl From<IpNet> for (IpAddr, u8) {
    fn from(net: IpNet) -> Self {
        (net.addr, net.prefix)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn net(s: &str, p: u8) -> Result<IpNet, IpNetError> {
        IpNet::new(s.parse().unwrap(), p)
    }

    #[test]
    fn refuses_host_bits_and_long_prefixes() {
        assert_eq!(net("10.0.0.1", 24), Err(IpNetError::HostBitsSet));
        assert_eq!(
            net("10.0.0.0", 33),
            Err(IpNetError::PrefixTooLong {
                prefix: 33,
                most: 32
            })
        );
        assert!(net("0.0.0.0", 0).is_ok());
        assert!(net("::", 0).is_ok());
        assert!(net("fd00::", 64).is_ok());
    }

    #[test]
    fn contains_and_overlaps() {
        let a = net("10.8.0.0", 16).unwrap();
        assert!(a.contains("10.8.200.1".parse().unwrap()));
        assert!(!a.contains("10.9.0.1".parse().unwrap()));
        assert!(!a.contains("::1".parse().unwrap()));
        assert!(a.overlaps(&net("10.8.3.0", 24).unwrap()));
        assert!(!a.overlaps(&net("192.168.0.0", 16).unwrap()));
    }

    #[test]
    fn hosts_and_interfaces() {
        let a = net("10.8.0.0", 30).unwrap();
        assert_eq!(a.v4_host(2), Some("10.8.0.2".parse().unwrap()));
        assert_eq!(a.v4_host(4), None);
        let six = net("fd12:3456::", 64).unwrap();
        assert_eq!(
            six.v6_with_interface(0x1234),
            Some("fd12:3456::1234".parse().unwrap())
        );
    }

    #[test]
    fn the_wire_form_is_checked() {
        let bytes = bincode::serialize(&("10.0.0.1".parse::<IpAddr>().unwrap(), 24u8)).unwrap();
        assert!(crate::codec::decode_bounded::<IpNet>(&bytes).is_err());
        let good = net("10.0.0.0", 24).unwrap();
        let round: IpNet =
            crate::codec::decode_bounded(&bincode::serialize(&good).unwrap()).unwrap();
        assert_eq!(round, good);
    }
}
