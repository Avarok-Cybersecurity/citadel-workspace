//! An interface's own address: an address and the prefix of the network it is on. Unlike an
//! [`IpNet`], its host bits are the point: `10.77.0.1/24` is host 1 of `10.77.0.0/24`.

use crate::net::{IpNet, IpNetError};
use std::net::IpAddr;

/// `addr/prefix` as a device is configured with it: the prefix is checked, the host bits kept.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct IfAddr {
    addr: IpAddr,
    prefix: u8,
}

impl IfAddr {
    pub fn new(addr: IpAddr, prefix: u8) -> Result<Self, IpNetError> {
        let most = crate::net::width(&addr);
        if prefix > most {
            return Err(IpNetError::PrefixTooLong { prefix, most });
        }
        Ok(Self { addr, prefix })
    }

    pub fn addr(&self) -> IpAddr {
        self.addr
    }

    pub fn prefix(&self) -> u8 {
        self.prefix
    }

    /// The network the address is on.
    pub fn network(&self) -> IpNet {
        IpNet::masked(self.addr, self.prefix)
    }
}

#[cfg(test)]
#[path = "if_addr_tests.rs"]
mod tests;
