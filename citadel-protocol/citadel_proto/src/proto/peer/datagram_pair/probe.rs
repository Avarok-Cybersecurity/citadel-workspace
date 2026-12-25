//! The full-size proof a pair gives before it carries a channel, and its keep-alive.
//!
//! A browser's stated datagram limit is not believed (`browser_datagrams`), and neither is a
//! relay's: a pair counts as up only once a datagram of the full budget has crossed to the
//! partner and its answer has come back. Each end asks; each end answers every ask it hears,
//! for the pair's whole life, so a later ask (a renewal's new session, a keep-alive) is answered
//! too. An answer is never answered, so two ends cannot echo one probe back and forth.
#![cfg_attr(
    target_family = "wasm",
    allow(
        dead_code,
        reason = "only the native seat (`udp_internal_interface::pair`) proves a pair; wasm uses the budget alone"
    )
)]

use crate::proto::misc::udp_internal_interface::BROWSER_DATAGRAM_BUDGET;

/// Every pair datagram is at most this long, and every probe exactly this long: the fixed
/// budget of the path, whatever either session could carry (the edge enforces the same 1,200).
pub const PAIR_DATAGRAM_BUDGET: usize = BROWSER_DATAGRAM_BUDGET;
/// How long an end tries for the proof, and how often it asks: early loss is real (WebKit lost
/// 3 in 1,000 in a session's first 200 ms), and the partner's seat may take a moment.
pub const PAIR_PROOF_DEADLINE: std::time::Duration = std::time::Duration::from_secs(1);
pub const PAIR_PROOF_INTERVAL: std::time::Duration = std::time::Duration::from_millis(100);

const MAGIC: &[u8; 8] = b"cwt-pair";
const ASK: u8 = 0;
const ANSWER: u8 = 1;

/// What a datagram on a pair is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PairProbe {
    /// The partner asks: answer it.
    Ask(u64),
    /// The partner answered an ask carrying this nonce.
    Answer(u64),
    /// Not a probe: the channel's own sealed datagram.
    Channel,
}

fn probe(kind: u8, nonce: u64) -> Vec<u8> {
    let mut bytes = vec![0u8; PAIR_DATAGRAM_BUDGET];
    bytes[..8].copy_from_slice(MAGIC);
    bytes[8] = kind;
    bytes[9..17].copy_from_slice(&nonce.to_be_bytes());
    bytes
}

/// A full-size ask carrying `nonce`.
pub fn ask(nonce: u64) -> Vec<u8> {
    probe(ASK, nonce)
}

/// The answer to an ask carrying `nonce`, as long as the ask was.
pub fn answer(nonce: u64) -> Vec<u8> {
    probe(ANSWER, nonce)
}

/// What `datagram` is. Only a full-size datagram is a probe: a short one proves nothing.
pub fn classify(datagram: &[u8]) -> PairProbe {
    if datagram.len() != PAIR_DATAGRAM_BUDGET || !datagram.starts_with(MAGIC) {
        return PairProbe::Channel;
    }
    let nonce = u64::from_be_bytes(datagram[9..17].try_into().expect("eight bytes"));
    match datagram[8] {
        ASK => PairProbe::Ask(nonce),
        ANSWER => PairProbe::Answer(nonce),
        _ => PairProbe::Channel,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_and_answers_are_full_size_and_told_apart() {
        assert_eq!(ask(7).len(), 1200);
        assert_eq!(classify(&ask(7)), PairProbe::Ask(7));
        assert_eq!(classify(&answer(7)), PairProbe::Answer(7));
        assert_eq!(classify(&ask(7)[..1199]), PairProbe::Channel);
        assert_eq!(classify(&[0u8; 1200]), PairProbe::Channel);
        let mut odd = ask(7);
        odd[8] = 9;
        assert_eq!(classify(&odd), PairProbe::Channel);
    }
}
