//! Which address family a socket address travels over (plan 18, IPv6 as an upgrade to IPv4).

use std::net::SocketAddr;

/// IPv4 waits nothing behind IPv6: both families start at once, as a node with no family policy
/// always did.
pub const NO_IPV6_HEAD_START: std::time::Duration = std::time::Duration::ZERO;

/// An address family.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum Family {
    V4,
    V6,
}

impl Family {
    /// An IPv4-mapped IPv6 address travels over IPv4, so it is IPv4.
    pub fn of(addr: &SocketAddr) -> Self {
        match addr.ip().to_canonical() {
            std::net::IpAddr::V4(_) => Family::V4,
            std::net::IpAddr::V6(_) => Family::V6,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Family;

    #[test]
    fn a_mapped_address_is_ipv4() {
        let of = |text: &str| Family::of(&text.parse().unwrap());
        assert_eq!(of("1.2.3.4:5"), Family::V4);
        assert_eq!(of("[::ffff:1.2.3.4]:5"), Family::V4);
        assert_eq!(of("[2001:db8::1]:5"), Family::V6);
    }
}
