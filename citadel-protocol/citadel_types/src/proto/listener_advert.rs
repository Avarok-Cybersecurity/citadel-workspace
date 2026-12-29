//! The addresses a server tells its clients it listens on (plan 18.3), so a client reached over
//! one family can race, heal onto and upgrade to the other. Sealed in the connect SUCCESS; a
//! server that advertises nothing sends nothing.

use serde::{Deserialize, Serialize};
use std::net::SocketAddr;

/// The most addresses an advertisement carries: a dual-stack host has one or two per family.
pub const MAX_ADVERTISED_LISTENERS: usize = 8;

/// A server's advertised listener addresses: at least one, at most
/// [`MAX_ADVERTISED_LISTENERS`], each one a client could dial, no two the same.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct AdvertisedListeners(Vec<SocketAddr>);

/// Why a list of addresses is not an advertisement.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ListenerAdvertError {
    /// Advertising with no address says nothing; a server that has none advertises nothing.
    Empty,
    TooMany(usize),
    /// An unspecified, multicast or broadcast address, or port 0: nothing a client could dial.
    NotDialable(SocketAddr),
    Duplicate(SocketAddr),
}

impl std::fmt::Display for ListenerAdvertError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Empty => f.write_str("no address is advertised"),
            Self::TooMany(n) => write!(
                f,
                "{n} addresses advertised; at most {MAX_ADVERTISED_LISTENERS} are"
            ),
            Self::NotDialable(addr) => write!(f, "{addr} is not an address a client could dial"),
            Self::Duplicate(addr) => write!(f, "{addr} is advertised twice"),
        }
    }
}

impl std::error::Error for ListenerAdvertError {}

impl AdvertisedListeners {
    pub fn new(addrs: Vec<SocketAddr>) -> Result<Self, ListenerAdvertError> {
        if addrs.is_empty() {
            return Err(ListenerAdvertError::Empty);
        }
        if addrs.len() > MAX_ADVERTISED_LISTENERS {
            return Err(ListenerAdvertError::TooMany(addrs.len()));
        }
        for (index, addr) in addrs.iter().enumerate() {
            if !dialable(addr) {
                return Err(ListenerAdvertError::NotDialable(*addr));
            }
            if addrs[..index].contains(addr) {
                return Err(ListenerAdvertError::Duplicate(*addr));
            }
        }
        Ok(Self(addrs))
    }

    pub fn addrs(&self) -> &[SocketAddr] {
        &self.0
    }
}

impl<'de> Deserialize<'de> for AdvertisedListeners {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let addrs = Vec::<SocketAddr>::deserialize(deserializer)?;
        Self::new(addrs).map_err(serde::de::Error::custom)
    }
}

fn dialable(addr: &SocketAddr) -> bool {
    let ip = addr.ip().to_canonical();
    let broadcast = matches!(ip, std::net::IpAddr::V4(v4) if v4.is_broadcast());
    addr.port() != 0 && !ip.is_unspecified() && !ip.is_multicast() && !broadcast
}

#[cfg(test)]
#[path = "listener_advert_tests.rs"]
mod tests;
