//! A datagram pair: one seat of a pair of two members' sessions on a relay's WebTransport edge
//! (deploy/wt-edge `/p/<token>`), which relays each datagram one side sends to the other side only.
//! It is the peer connection's unreliable channel through our own relay, for all unreliable traffic.
//!
//! A member's agent asks its workspace server with `WorkspaceTurnRequest::DatagramPair`, naming the
//! other member, a nonce and, unless it opens the pair, the relay. ONE end opens, by the rule the
//! SDK already has for ties (the lower account leads): it sends a fresh nonce and no relay, then
//! tells the other end the nonce and the relay its grant names over their own session. The other
//! end asks with both. Two ends opening at once would make two pairs, possibly on two relays, that
//! never meet. Asking again with the relay named, before `renew_by`, is the renewal: the same pair
//! and seat, a fresh token; the agent opens a new session in the same seat, which replaces the old.
//!
//! The server orders the two members and assigns the seat; nothing is stored, and only those two
//! members can ever hold a seat of the pair. The grant's URL holds the token: it is a credential,
//! never logged, never handed to a window. Whether VPN traffic may use a pair is the path policy's,
//! held at the two ends, not the mint's.

use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A pair's nonce: 16 random bytes, as lowercase hex.
pub const DATAGRAM_PAIR_NONCE_HEX_CHARS: usize = 32;

/// Whether `nonce` is a pair's nonce: exactly 32 lowercase hex digits.
pub fn is_datagram_pair_nonce(nonce: &str) -> bool {
    nonce.len() == DATAGRAM_PAIR_NONCE_HEX_CHARS
        && nonce
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// One seat, for one member, until `expires_at`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DatagramPairGrant {
    /// The relay's id in deploy/turn/inventory.json: what the other end names when it asks.
    pub relay_id: String,
    /// `https://<relay>.wt.avarok.net/p/<token>`, the WebTransport session for this seat.
    #[debug(with = crate::secret_debug_fmt)]
    pub url: String,
    /// When the token stops admitting a session (unix seconds). A session it admitted lasts up to
    /// the edge's own limit, an hour.
    #[ts(type = "bigint")]
    pub expires_at: u64,
    /// When to ask again for the same seat (unix seconds).
    #[ts(type = "bigint")]
    pub renew_by: u64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_grant_reads_what_the_durable_object_writes_and_never_prints_its_url() {
        // deploy/tenant-worker control/wt/pairs.mjs's answer, verbatim but for the token.
        let json = r#"{"relay_id":"turn1","url":"https://turn1.wt.avarok.net/p/01ab","expires_at":1800000600,"renew_by":1800000480}"#;
        let grant: DatagramPairGrant = serde_json::from_str(json).unwrap();
        assert_eq!(grant.relay_id, "turn1");
        assert_eq!(
            (grant.expires_at, grant.renew_by),
            (1_800_000_600, 1_800_000_480)
        );
        let printed = format!("{grant:?}");
        assert!(!printed.contains("/p/"), "{printed}");
    }

    #[test]
    fn a_nonce_is_exactly_32_lowercase_hex_digits() {
        assert!(is_datagram_pair_nonce("0123456789abcdef0123456789abcdef"));
        for bad in [
            "0123456789ABCDEF0123456789abcdef",
            "0123456789abcdef0123456789abcde",
            "0123456789abcdef0123456789abcdef0",
            "0123456789abcdeg0123456789abcdef",
            "",
        ] {
            assert!(!is_datagram_pair_nonce(bad), "{bad}");
        }
    }
}
