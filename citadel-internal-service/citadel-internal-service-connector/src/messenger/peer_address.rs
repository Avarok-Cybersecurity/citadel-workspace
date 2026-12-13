//! Who an ILM conversation is with: one device of one account.
//!
//! Each device of an account runs its own agent and its own ILM, numbering its messages from its
//! own store. A conversation keyed by the account alone puts a second device's ids under the
//! first one's delivery frontier, where they are acknowledged as duplicates and never delivered
//! (`docs/MULTI-DEVICE-SESSIONS.md` in the workspace, "ILM queues per device"). So the peer is
//! the device.
//!
//! On the wire an address is the account's cid alone, as it always was, so frames are unchanged
//! for older agents. A received frame names `FIRST_DEVICE` until the receiving host sets the
//! device from the link it arrived on ([`PeerAddress::on_device`]).

use citadel_user::device_cert::{DeviceId, FIRST_DEVICE};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;

#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct PeerAddress {
    pub cid: u64,
    pub device: DeviceId,
}

impl PeerAddress {
    pub const fn new(cid: u64, device: DeviceId) -> Self {
        Self { cid, device }
    }

    /// The account's first device: what an address read from the wire names.
    pub const fn first_device(cid: u64) -> Self {
        Self::new(cid, FIRST_DEVICE)
    }

    /// This address with its device set, as learned from the link a frame arrived on.
    pub const fn on_device(self, device: DeviceId) -> Self {
        Self::new(self.cid, device)
    }
    /// The whole address as a stored record keeps it, unlike the wire form below: the cid's
    /// eight little-endian bytes, then the device's sixteen.
    pub fn to_stored(&self) -> Vec<u8> {
        [&self.cid.to_le_bytes()[..], &self.device[..]].concat()
    }

    pub fn from_stored(bytes: &[u8]) -> Result<Self, String> {
        let (cid, device) = bytes
            .split_first_chunk::<8>()
            .ok_or_else(|| format!("a stored address of {} bytes", bytes.len()))?;
        let device: DeviceId = device
            .try_into()
            .map_err(|_| format!("a stored address of {} bytes", bytes.len()))?;
        Ok(Self::new(u64::from_le_bytes(*cid), device))
    }
}

/// The first device's address is the bare cid, so the row keys an older agent wrote are the
/// first device's; another device's adds `.` and its id in hex.
impl fmt::Display for PeerAddress {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.cid)?;
        if self.device != FIRST_DEVICE {
            write!(f, ".")?;
            for byte in self.device {
                write!(f, "{byte:02x}")?;
            }
        }
        Ok(())
    }
}

impl Serialize for PeerAddress {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.cid.serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for PeerAddress {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        u64::deserialize(deserializer).map(Self::first_device)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECOND: DeviceId = [0xab; 16];

    /// Control: store `FIRST_DEVICE` in place of the device in `to_stored` → the second device
    /// reads back as the first.
    #[test]
    fn a_stored_address_keeps_its_device() {
        let address = PeerAddress::new(7, SECOND);
        assert_eq!(PeerAddress::from_stored(&address.to_stored()), Ok(address));
        assert!(PeerAddress::from_stored(&[1, 2, 3]).is_err());
    }

    #[test]
    fn the_wire_carries_the_cid_alone() {
        let address = PeerAddress::new(7, SECOND);
        let bytes = bincode2::serialize(&address).unwrap();
        assert_eq!(bytes, bincode2::serialize(&7u64).unwrap());
        let back: PeerAddress = bincode2::deserialize(&bytes).unwrap();
        assert_eq!(back, PeerAddress::first_device(7));
        assert_eq!(back.on_device(SECOND), address);
    }

    #[test]
    fn the_first_devices_key_is_the_legacy_one_and_others_differ() {
        assert_eq!(PeerAddress::first_device(7).to_string(), "7");
        let other = PeerAddress::new(7, SECOND).to_string();
        assert_eq!(other, format!("7.{}", "ab".repeat(16)));
        assert_ne!(PeerAddress::new(7, [1; 16]).to_string(), other);
    }
}
