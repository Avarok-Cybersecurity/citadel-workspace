//! A pairing token: what lets a session be one side of a datagram pair (`/p/<token>`), checked
//! without keys to anything it carries. The tenant Worker mints it, with a key derived from the
//! secret it already shares with this relay, and hands each member its own side over that member's
//! encrypted session. Pure: no clock (callers pass `now`), no I/O.
//!
//! Layout, hex in the path: version (1) || pair id (16) || side (1) || expires, Unix seconds (8)
//! || workspace tag (12) || byte-rate ceiling, bytes per second (4) || MAC (32); integers big
//! endian. The MAC is HMAC-SHA256 over this relay's id, a zero byte and the 42-byte body, so a
//! token for one relay is refused by another. Its key is HMAC-SHA256(edge secret, `KEY_LABEL`):
//! the token never uses the edge secret itself, which the workspace's ingress checks for
//! something else. Symmetric, so post-quantum as it stands.
//!
//! The tag is the opaque daily name TURN credentials carry (tenant-worker control/turn/pool.mjs
//! `workspaceTag`), so use can be counted by workspace without naming one. The ceiling is the
//! minter's decision (it knows the plan); the edge enforces the lower of it and its own rate.
//! `tests/fixtures/pair-token.json` is the vector the Worker's minter must reproduce.

use aws_lc_rs::hmac;

pub const VERSION: u8 = 1;
pub const KEY_LABEL: &[u8] = b"citadel-wt-edge pair token v1";
const BODY: usize = 1 + 16 + 1 + 8 + 12 + 4;
const LEN: usize = BODY + 32;
/// The token's length in the path.
pub const HEX_LEN: usize = LEN * 2;

/// Which pair, which of its two ends, and what it is counted against and limited to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Claim {
    pub pair: [u8; 16],
    pub side: Side,
    pub tag: [u8; 12],
    pub bytes_per_second: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Side {
    A,
    B,
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::A => Side::B,
            Side::B => Side::A,
        }
    }
}

/// Why a token is not accepted. All of them are answered the same way (403).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Invalid {
    Malformed,
    Forged,
    Expired,
}

/// The MAC key for an edge's secret (the hex string the edge reads from its secret file).
pub fn key(edge_secret: &str) -> hmac::Key {
    let outer = hmac::Key::new(hmac::HMAC_SHA256, edge_secret.as_bytes());
    let derived = hmac::sign(&outer, KEY_LABEL);
    hmac::Key::new(hmac::HMAC_SHA256, derived.as_ref())
}

/// The MAC a token's body carries on relay `relay_id`.
pub fn sign(key: &hmac::Key, relay_id: &str, body: &[u8]) -> [u8; 32] {
    let mut ctx = hmac::Context::with_key(key);
    ctx.update(relay_id.as_bytes());
    ctx.update(&[0]);
    ctx.update(body);
    ctx.sign()
        .as_ref()
        .try_into()
        .expect("HMAC-SHA256 is 32 bytes")
}

/// The claim a token makes, if it is for `relay_id` under one of `keys` (the current secret's,
/// and the previous one's during a rotation), intact, and not past its expiry at `now_secs`.
/// The comparison is constant time.
pub fn verify(
    token: &str,
    relay_id: &str,
    keys: &[hmac::Key],
    now_secs: u64,
) -> Result<Claim, Invalid> {
    let bytes = from_hex(token).ok_or(Invalid::Malformed)?;
    let (body, tag) = bytes.split_at(BODY);
    if body[0] != VERSION {
        return Err(Invalid::Malformed);
    }
    let side = match body[17] {
        0 => Side::A,
        1 => Side::B,
        _ => return Err(Invalid::Malformed),
    };
    let genuine = keys.iter().any(|key| {
        let expected = sign(key, relay_id, body);
        aws_lc_rs::constant_time::verify_slices_are_equal(&expected, tag).is_ok()
    });
    if !genuine {
        return Err(Invalid::Forged);
    }
    let expires = u64::from_be_bytes(body[18..26].try_into().expect("8 bytes"));
    if now_secs >= expires {
        return Err(Invalid::Expired);
    }
    let bytes_per_second = u32::from_be_bytes(body[38..42].try_into().expect("4 bytes"));
    if bytes_per_second == 0 {
        return Err(Invalid::Malformed);
    }
    Ok(Claim {
        pair: body[1..17].try_into().expect("16 bytes"),
        side,
        tag: body[26..38].try_into().expect("12 bytes"),
        bytes_per_second,
    })
}

/// Lowercase hex of exactly `LEN` bytes, or nothing.
fn from_hex(text: &str) -> Option<[u8; LEN]> {
    let text = text.as_bytes();
    if text.len() != HEX_LEN {
        return None;
    }
    let digit = |c: u8| match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        _ => None,
    };
    let mut out = [0u8; LEN];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = digit(text[2 * i])? << 4 | digit(text[2 * i + 1])?;
    }
    Some(out)
}

#[cfg(test)]
#[path = "pair_token_tests.rs"]
mod tests;
