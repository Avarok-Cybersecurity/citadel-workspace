//! The connection's datagram pair: a seat each on one of our relays' WebTransport edges, whose
//! datagrams carry the connection's unreliable channel when no direct path does.
//!
//! Three values. `None`: no pair. `Wanted`: an end wants one, which costs it nothing. `Pair`: the
//! nonce and the relay both ends ask their own seat with. Unordered, and merged to the Leader's,
//! so when proposals cross the lower CID's stands. Only the Leader mints an opening seat: it
//! answers an agreed `Wanted`, or its own demand, by asking its workspace server for a seat and
//! proposing `Pair`, or by proposing `None` when it cannot have one. So exactly one pair is ever
//! opened, and a Loser never spends a mint on a proposal that loses.
//!
//! Agreeing settles the pair's coordinates and nothing more. A seat refused or a proof that fails
//! after agreeing is never reported to the negotiator (that path is its deliberate drop, which
//! closes it for the connection's life); each end sees it by itself. Every new attempt is a new
//! agreement with a fresh nonce: the edge closes a seat left alone, so the agreement is what
//! makes both ends sit down together. Renewing a seat in the same pair changes nothing here.

use crate::ids::SettingId;
use crate::setting::{ApplyPath, Setting};
use serde::{Deserialize, Serialize};

/// A pair's nonce: 16 random bytes, as lowercase hex.
pub const DATAGRAM_PAIR_NONCE_HEX_CHARS: usize = 32;
/// The longest relay id a value may name (deploy/turn/inventory.json ids are a few characters).
pub const MAX_RELAY_ID_CHARS: usize = 64;

/// No pair, a pair wanted, or the one both ends take a seat of. All three exist from the first
/// build: a value one end cannot read that crosses one of the other's closes the negotiation, so
/// a value added later needs a capability bit of its own.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum DatagramPair {
    None,
    Wanted,
    Pair { nonce: String, relay_id: String },
}

fn is_nonce(nonce: &str) -> bool {
    nonce.len() == DATAGRAM_PAIR_NONCE_HEX_CHARS
        && nonce
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn is_relay_id(relay_id: &str) -> bool {
    (1..=MAX_RELAY_ID_CHARS).contains(&relay_id.len())
        && relay_id
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
}

impl Setting for DatagramPair {
    const ID: SettingId = SettingId::DATAGRAM_PAIR;
    /// A pair is this connection's alone: the next connection asks for its own.
    const PERSIST: bool = false;

    fn merge(leader: &Self, _loser: &Self) -> Self {
        leader.clone()
    }

    fn is_downgrade(_from: &Self, _to: &Self) -> Option<bool> {
        None
    }

    fn path(_from: &Self, _to: &Self) -> ApplyPath {
        ApplyPath::InBandLocal
    }

    fn is_supported(&self) -> bool {
        match self {
            Self::None | Self::Wanted => true,
            Self::Pair { nonce, relay_id } => is_nonce(nonce) && is_relay_id(relay_id),
        }
    }

    /// Taking a seat costs the node nothing it limits: there is no bound.
    type Bound = ();

    fn exceeds(&self, _bound: &()) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(nonce: &str, relay_id: &str) -> DatagramPair {
        DatagramPair::Pair {
            nonce: nonce.into(),
            relay_id: relay_id.into(),
        }
    }

    const NONCE: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn only_a_well_formed_nonce_and_relay_id_may_be_negotiated() {
        assert!(DatagramPair::None.is_supported());
        assert!(DatagramPair::Wanted.is_supported());
        assert!(pair(NONCE, "turn1").is_supported());
        assert!(pair(NONCE, "wt-edge-2").is_supported());
        for (nonce, relay) in [
            ("0123456789ABCDEF0123456789abcdef", "turn1"),
            ("0123456789abcdef0123456789abcde", "turn1"),
            (NONCE, ""),
            (NONCE, "Turn1"),
            (NONCE, "turn1/../x"),
            (NONCE, &"a".repeat(MAX_RELAY_ID_CHARS + 1)),
        ] {
            assert!(!pair(nonce, relay).is_supported(), "{nonce} {relay}");
        }
    }

    #[test]
    fn crossing_proposals_take_the_leaders_pair() {
        let leaders = pair(NONCE, "turn1");
        let losers = pair(&"f".repeat(32), "turn2");
        assert_eq!(DatagramPair::merge(&leaders, &losers), leaders);
        assert_eq!(
            DatagramPair::merge(&DatagramPair::None, &losers),
            DatagramPair::None
        );
        assert_eq!(
            DatagramPair::merge(&leaders, &DatagramPair::Wanted),
            leaders,
            "a Loser's want crossing the Leader's pair: one pair, the Leader's"
        );
    }
}
