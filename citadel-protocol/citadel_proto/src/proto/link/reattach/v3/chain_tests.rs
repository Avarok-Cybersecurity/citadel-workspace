//! The answer function's vectors (D1) and the chain's derivation (B7, B9).

use super::chain::Challenge;
use proptest::prelude::*;
use sha3::{Digest, Sha3_256};

fn challenge(a: u128, b: u128) -> Challenge {
    let mut bytes = [0u8; 32];
    bytes[..16].copy_from_slice(&a.to_be_bytes());
    bytes[16..].copy_from_slice(&b.to_be_bytes());
    Challenge(bytes)
}

fn sha3(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha3_256::new();
    for part in parts {
        h.update(part);
    }
    h.finalize().into()
}

/// D1: the product wraps, so the largest halves are a defined answer, not a panic.
#[test]
fn the_answer_matches_its_vectors() {
    for (a, b, product) in [
        (3u128, 5u128, 15u128),
        (u128::MAX, 2, u128::MAX - 1),
        (u128::MAX, u128::MAX, 1),
        (1 << 127, 2, 0),
    ] {
        let expected = sha3(&[
            b"citadel/resume/v3/answer",
            &a.to_be_bytes(),
            &b.to_be_bytes(),
            &product.to_be_bytes(),
        ]);
        assert_eq!(challenge(a, b).answer(), expected, "{a} x {b}");
    }
    assert_ne!(challenge(1, 2).answer(), challenge(2, 1).answer());
}

/// B7: the next link is exactly the SHA3-256 the design names, computed here independently.
#[test]
fn the_next_challenge_is_the_kdf_of_its_inputs() {
    let (c, r, s) = (challenge(7, 9), [0x11; 32], [0x22; 32]);
    let expected = sha3(&[
        b"citadel/resume/chain/v1",
        &4u64.to_be_bytes(),
        &12u32.to_be_bytes(),
        &c.0,
        &r,
        &s,
    ]);
    assert_eq!(c.next(4, 12, &r, &s).0, expected);
}

proptest! {
    /// B9: flipping one bit of any one input changes the next link, so a link and four of the
    /// five inputs never give it.
    #[test]
    fn changing_any_single_chain_input_changes_the_next_link(
        n in any::<u64>(), v in any::<u32>(), c in any::<[u8; 32]>(), r in any::<[u8; 32]>(),
        s in any::<[u8; 32]>(), which in 0usize..5, bit in 0usize..256,
    ) {
        let base = Challenge(c).next(n, v, &r, &s);
        let flip32 = |mut x: [u8; 32]| { x[bit / 8] ^= 1 << (bit % 8); x };
        let moved = match which {
            0 => Challenge(c).next(n ^ (1 << (bit % 64)), v, &r, &s),
            1 => Challenge(c).next(n, v ^ (1 << (bit % 32)), &r, &s),
            2 => Challenge(flip32(c)).next(n, v, &r, &s),
            3 => Challenge(c).next(n, v, &flip32(r), &s),
            _ => Challenge(c).next(n, v, &r, &flip32(s)),
        };
        prop_assert_ne!(base, moved);
    }
}

/// B7, across the wire: both ends of a session derive the same next link from their own ratchet,
/// and another session's ratchet derives another.
#[test]
fn both_ends_derive_the_same_next_link() {
    use crate::proto::link::reattach::tests::session_keys;
    use citadel_crypt::ratchets::Ratchet;
    let ((client, server), (_, stranger)) = (session_keys(), session_keys());
    let (c, r) = (challenge(5, 6), [0x33; 32]);
    let at_client = c.next_under(1, &r, &client).unwrap();
    assert_eq!(at_client, c.next_under(1, &r, &server).unwrap());
    assert_ne!(at_client, c.next_under(1, &r, &stranger).unwrap());
    let s_v = server
        .export_secret(b"citadel/resume/chain/v1", &[])
        .unwrap();
    assert_eq!(at_client, c.next(1, server.version(), &r, &s_v));
    assert_ne!(s_v, server.export_secret(b"another label", &[]).unwrap());
}
