//! Where servers outside last saw this host at.

use std::net::IpAddr;
use std::sync::Mutex;

/// The public addresses servers outside last saw this host at, one of each family: its own, or
/// its router's. Kept until another is seen, for what must go on treating them as its own.
pub struct SeenAt(Mutex<[Option<IpAddr>; 2]>);

/// The host's.
pub static SEEN_AT: SeenAt = SeenAt::new();

impl SeenAt {
    pub const fn new() -> Self {
        Self(Mutex::new([None, None]))
    }

    fn both(&self) -> std::sync::MutexGuard<'_, [Option<IpAddr>; 2]> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn put(&self, seen: impl IntoIterator<Item = IpAddr>) {
        let mut both = self.both();
        for addr in seen {
            both[usize::from(addr.is_ipv6())] = Some(addr);
        }
    }

    pub fn get(&self) -> Vec<IpAddr> {
        self.both().iter().flatten().copied().collect()
    }
}

impl Default for SeenAt {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_host_is_seen_at_the_last_address_of_each_family() {
        let seen = SeenAt::new();
        assert!(seen.get().is_empty());
        let at = |addr: &str| addr.parse::<IpAddr>().unwrap();
        seen.put([at("203.0.113.7"), at("2001:db8::7")]);
        seen.put([]);
        seen.put([at("203.0.113.9")]);
        assert_eq!(seen.get(), [at("203.0.113.9"), at("2001:db8::7")]);
    }
}
