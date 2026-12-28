//! An account's RE-VFS roots: the `current` one, which is the seed its recovery phrase encodes,
//! and the `retired` ones its objects may still be sealed under while a re-key after a phrase
//! regeneration is unfinished (rekey.rs), or for good on another device. Pure: no I/O, no key storage.
//!
//! A root is never written in the clear: `encode` is what `seal.rs` seals.

use super::seal::SEED_LEN;
use zeroize::Zeroizing;

pub(crate) type Root = Zeroizing<[u8; SEED_LEN]>;
/// `RevfsKey::id`: names a key on every group sealed under it and reveals nothing about it.
pub(crate) type KeyId = [u8; 8];

#[derive(Clone)]
pub(crate) struct Roots {
    pub current: Root,
    pub retired: Vec<Root>,
}

impl std::fmt::Debug for Roots {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Roots(current, {} retired, redacted)",
            self.retired.len()
        )
    }
}

impl Roots {
    pub(crate) fn new(current: &[u8; SEED_LEN]) -> Self {
        Self {
            current: Zeroizing::new(*current),
            retired: Vec::new(),
        }
    }

    /// `current ‖ retired…`, each 32 bytes.
    pub(crate) fn encode(&self) -> Zeroizing<Vec<u8>> {
        let mut out = Zeroizing::new(Vec::with_capacity(SEED_LEN * (1 + self.retired.len())));
        out.extend_from_slice(self.current.as_slice());
        for root in &self.retired {
            out.extend_from_slice(root.as_slice());
        }
        out
    }

    /// `None` unless `bytes` is one or more whole roots.
    pub(crate) fn decode(bytes: &[u8]) -> Option<Self> {
        let (chunks, rest) = bytes.as_chunks::<SEED_LEN>();
        if chunks.is_empty() || !rest.is_empty() {
            return None;
        }
        let mut roots = chunks.iter().map(|chunk| Zeroizing::new(*chunk));
        let current = roots.next()?;
        Some(Self {
            current,
            retired: roots.collect(),
        })
    }

    /// `next` becomes the current root; the one it replaces is retired, and stays: an object
    /// another device of the account stored may need it, which this one cannot know.
    pub(crate) fn rotate(&mut self, next: &[u8; SEED_LEN]) {
        let next = Self::new(next);
        let before = std::mem::replace(self, next);
        self.add(&before);
    }

    /// Every root of `others` this holds under neither name is retired here; the current stays.
    pub(crate) fn add(&mut self, others: &Self) {
        for root in others.all() {
            if !self.holds(root) {
                self.retired.push(root.clone());
            }
        }
    }

    pub(crate) fn holds(&self, root: &Root) -> bool {
        self.all().any(|held| **held == **root)
    }

    /// The current root, then the retired ones.
    pub(crate) fn all(&self) -> impl Iterator<Item = &Root> {
        std::iter::once(&self.current).chain(&self.retired)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roots_round_trip_and_a_partial_root_is_refused() {
        let mut roots = Roots::new(&[1; 32]);
        roots.rotate(&[2; 32]);
        let decoded = Roots::decode(&roots.encode()).unwrap();
        assert_eq!(*decoded.current, [2; 32]);
        assert_eq!(decoded.retired.len(), 1);
        assert_eq!(*decoded.retired[0], [1; 32]);
        assert!(Roots::decode(&[0; 33]).is_none());
        assert!(Roots::decode(&[]).is_none());
    }

    #[test]
    fn rotating_retires_the_current_root_once() {
        let mut roots = Roots::new(&[1; 32]);
        roots.rotate(&[1; 32]);
        assert!(roots.retired.is_empty(), "the same root is not a rotation");
        roots.rotate(&[2; 32]);
        roots.rotate(&[3; 32]);
        assert_eq!(*roots.current, [3; 32]);
        assert_eq!(roots.retired.len(), 2);
    }

    #[test]
    fn roots_from_elsewhere_are_added_once_and_none_goes() {
        let mut here = Roots::new(&[1; 32]);
        here.rotate(&[2; 32]);
        let mut there = Roots::new(&[1; 32]);
        there.rotate(&[3; 32]);
        here.add(&there);
        here.add(&there);
        let held: Vec<u8> = here.all().map(|root| root[0]).collect();
        assert_eq!(held, [2, 1, 3]);
    }

    #[test]
    fn a_retired_root_can_be_current_again_and_is_held_once() {
        let mut roots = Roots::new(&[1; 32]);
        roots.rotate(&[2; 32]);
        roots.rotate(&[1; 32]);
        let held: Vec<u8> = roots.all().map(|root| root[0]).collect();
        assert_eq!(held, [1, 2]);
    }

    #[test]
    fn a_debug_string_holds_no_root() {
        let roots = Roots::new(&[0xAB; 32]);
        assert!(!format!("{roots:?}").contains("171"));
    }
}
