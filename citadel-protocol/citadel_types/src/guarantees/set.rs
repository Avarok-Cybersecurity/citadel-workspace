//! [`GuaranteeSet`]: the guarantees a type carries, as a `const` value for code that decides at
//! runtime (telemetry, a UI, a carrier chosen at runtime). It is emitted by
//! [`crate::guarantees!`] from the same line as the type's marker impls, so the two cannot
//! drift.

use super::scope::Reach;

/// One guarantee, by name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Guarantee {
    Checksum,
    Framed,
    AtMostOnce,
    Ordered,
    Reliable,
    Confidential,
    Authenticated,
    ReplayProtected,
    ForwardSecret,
    PostQuantum,
    PqPeerAuthenticated,
    NonRepudiable,
}

impl Guarantee {
    /// The slot of a sequence guarantee (one scoped by lifetime), or `None` for one that holds
    /// frame by frame.
    const fn sequence_slot(self) -> Option<usize> {
        match self {
            Guarantee::AtMostOnce => Some(0),
            Guarantee::Ordered => Some(1),
            Guarantee::Reliable => Some(2),
            _ => None,
        }
    }

    const fn bit(self) -> u16 {
        1 << self as u16
    }
}

/// The guarantees one type carries, with their scopes and quantities.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct GuaranteeSet {
    flags: u16,
    /// The reach of `AtMostOnce`, `Ordered`, `Reliable`, as `Reach as u8`; 0 is absent.
    reach: [u8; 3],
    replay_window: u64,
    retained_epochs: u32,
}

impl GuaranteeSet {
    /// No guarantee at all.
    pub const EMPTY: GuaranteeSet = GuaranteeSet {
        flags: 0,
        reach: [0; 3],
        replay_window: 0,
        retained_epochs: 0,
    };

    /// Whether `g` holds at all (at some scope, for a sequence guarantee).
    pub const fn has(&self, g: Guarantee) -> bool {
        self.flags & g.bit() != 0
    }

    /// Whether `g` holds at `at`. A guarantee that holds frame by frame holds at every scope.
    pub const fn holds_at(&self, g: Guarantee, at: Reach) -> bool {
        match self.reach(g) {
            Some(reach) => reach.covers(at),
            None => self.has(g) && g.sequence_slot().is_none(),
        }
    }

    /// The widest scope a sequence guarantee holds at, or `None` if it is absent or not a
    /// sequence guarantee.
    pub const fn reach(&self, g: Guarantee) -> Option<Reach> {
        match g.sequence_slot() {
            Some(slot) => match self.reach[slot] {
                1 => Some(Reach::Connection),
                2 => Some(Reach::Process),
                3 => Some(Reach::Durable),
                _ => None,
            },
            None => None,
        }
    }

    /// The replay window in packets, if [`Guarantee::ReplayProtected`] holds.
    pub const fn replay_window(&self) -> Option<u64> {
        if self.has(Guarantee::ReplayProtected) {
            Some(self.replay_window)
        } else {
            None
        }
    }

    /// The key versions kept, if [`Guarantee::ForwardSecret`] holds.
    pub const fn retained_epochs(&self) -> Option<u32> {
        if self.has(Guarantee::ForwardSecret) {
            Some(self.retained_epochs)
        } else {
            None
        }
    }

    /// `self` with `g`; a sequence guarantee at [`Reach::Connection`]. For [`crate::guarantees!`].
    #[doc(hidden)]
    pub const fn with(self, g: Guarantee) -> Self {
        assert!(
            !matches!(g, Guarantee::ReplayProtected | Guarantee::ForwardSecret),
            "ReplayProtected and ForwardSecret carry a quantity"
        );
        self.with_reach(g, Reach::Connection)
    }

    #[doc(hidden)]
    pub const fn with_replay_window(mut self, window: u64) -> Self {
        self.flags |= Guarantee::ReplayProtected.bit();
        self.replay_window = window;
        self
    }

    #[doc(hidden)]
    pub const fn with_retained_epochs(mut self, epochs: u32) -> Self {
        self.flags |= Guarantee::ForwardSecret.bit();
        self.retained_epochs = epochs;
        self
    }

    /// `self` with `g` as `inner` has it: same scope, same quantity. For a wrapper's `keep`.
    #[doc(hidden)]
    pub const fn keep(self, inner: GuaranteeSet, g: Guarantee) -> Self {
        if !inner.has(g) {
            return self;
        }
        match g {
            Guarantee::ReplayProtected => self.with_replay_window(inner.replay_window),
            Guarantee::ForwardSecret => self.with_retained_epochs(inner.retained_epochs),
            _ => match inner.reach(g) {
                Some(reach) => self.with_reach(g, reach),
                None => self.with_reach(g, Reach::Connection),
            },
        }
    }

    /// `self` with the sequence guarantee `g` one scope above `inner`'s. For a wrapper's `lift`.
    #[doc(hidden)]
    pub const fn lift(self, inner: GuaranteeSet, g: Guarantee) -> Self {
        assert!(
            g.sequence_slot().is_some(),
            "only a sequence guarantee lifts"
        );
        match inner.reach(g) {
            Some(reach) => self.with_reach(g, reach.lifted()),
            None => self,
        }
    }

    const fn with_reach(mut self, g: Guarantee, reach: Reach) -> Self {
        self.flags |= g.bit();
        if let Some(slot) = g.sequence_slot() {
            self.reach[slot] = reach as u8;
        }
        self
    }
}
