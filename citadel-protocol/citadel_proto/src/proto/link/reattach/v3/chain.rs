//! The resumption challenge and its chain (`docs/plans/zero-rtt-resumption/CRYPTO.md` §1, §3).
//!
//! A session's first challenge is drawn at random and issued sealed at connect. Every later one is
//! derived from the one before it, fresh server randomness `r` delivered sealed, and a secret of
//! the ratchet version that sealed `r`, so knowing one link gives nothing about the next to anyone
//! without the live ratchet. One chain covers both triggers, a committed resume and a rekey, so
//! its index counts links.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use sha3::{Digest, Sha3_256};

const ANSWER_DOMAIN: &[u8] = b"citadel/resume/v3/answer";
const CHAIN_DOMAIN: &[u8] = b"citadel/resume/chain/v1";

/// One link of a session's challenge chain: `a ‖ b`, two u128s, as 32 bytes.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) struct Challenge(pub(crate) [u8; 32]);

impl std::fmt::Debug for Challenge {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Challenge(..)")
    }
}

impl Challenge {
    fn halves(&self) -> (u128, u128) {
        let (a, b) = self.0.split_at(16);
        let half = |h: &[u8]| u128::from_be_bytes(h.try_into().expect("16 bytes"));
        (half(a), half(b))
    }

    /// The answer a proof seals (CRYPTO.md §1): the challenge hashed with the owner's wrapping
    /// product of its two halves, which depends on nothing but the challenge.
    pub(crate) fn answer(&self) -> [u8; 32] {
        let (a, b) = self.halves();
        Sha3_256::new()
            .chain_update(ANSWER_DOMAIN)
            .chain_update(a.to_be_bytes())
            .chain_update(b.to_be_bytes())
            .chain_update(a.wrapping_mul(b).to_be_bytes())
            .finalize()
            .into()
    }

    /// Link `next_index` (`n + 1`), from this link (`c_n`), the server's fresh `r` and `s_v`, the
    /// secret both ends export from ratchet version `v`, the version `r` was sealed under.
    pub(crate) fn next(&self, next_index: u64, v: u32, r: &[u8; 32], s_v: &[u8; 32]) -> Self {
        Self(
            Sha3_256::new()
                .chain_update(CHAIN_DOMAIN)
                .chain_update(next_index.to_be_bytes())
                .chain_update(v.to_be_bytes())
                .chain_update(self.0)
                .chain_update(r)
                .chain_update(s_v)
                .finalize()
                .into(),
        )
    }

    /// Link `next_index` as both ends derive it: `r` arrived sealed under `ratchet`'s version,
    /// and `s_v` is that version's exported secret.
    pub(crate) fn next_under<R: Ratchet>(
        &self,
        next_index: u64,
        r: &[u8; 32],
        ratchet: &R,
    ) -> Result<Self, NetworkError> {
        Ok(self.next(next_index, ratchet.version(), r, &exported(ratchet)?))
    }
}

/// `s_v`: the chain's secret of `ratchet`'s version, which both ends export alike.
pub(crate) fn exported<R: Ratchet>(ratchet: &R) -> Result<[u8; 32], NetworkError> {
    ratchet.export_secret(CHAIN_DOMAIN, &[])
}

/// `s_v` of a P2P ratchet, whose two ends carry different CIDs: exported without the CID, under
/// `pair`, the link's ids in its place.
pub(crate) fn exported_for_pair<R: Ratchet>(
    ratchet: &R,
    pair: &[u8],
) -> Result<[u8; 32], NetworkError> {
    ratchet.export_pair_secret(CHAIN_DOMAIN, pair)
}
