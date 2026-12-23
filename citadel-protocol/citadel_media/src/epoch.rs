//! The call epoch: which run of a sender a fragment belongs to.
//!
//! A sender stamps every fragment with its epoch, and its sequences count within it. A sender
//! that starts over (its session rebuilt under a live call) does so under a newer epoch, so a
//! receiver tells its new frames from a dead run's stragglers exactly, by the header alone.

/// Whether `epoch` is newer than `than`, in serial-number arithmetic: correct across the wrap
/// from `u16::MAX` to 0 for any two epochs fewer than 2^15 apart.
pub const fn is_newer(epoch: u16, than: u16) -> bool {
    (epoch.wrapping_sub(than) as i16) > 0
}

/// What a receiver does with a fragment of a given epoch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EpochAdmit {
    /// The epoch the receiver is locked to, or its first.
    Current,
    /// A newer epoch: the sender started over. The lock moves to it.
    Newer { from: u16 },
    /// An older epoch: a straggler from a run that has ended. Dropped.
    Older { current: u16 },
}

/// The epoch a receiver is locked to: the first it saw, then the newest.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct EpochLock(Option<u16>);

impl EpochLock {
    pub const fn current(&self) -> Option<u16> {
        self.0
    }

    /// Judges `epoch`, moving the lock when it is newer.
    pub fn admit(&mut self, epoch: u16) -> EpochAdmit {
        match self.0 {
            None => {
                self.0 = Some(epoch);
                EpochAdmit::Current
            }
            Some(current) if current == epoch => EpochAdmit::Current,
            Some(current) if is_newer(epoch, current) => {
                self.0 = Some(epoch);
                EpochAdmit::Newer { from: current }
            }
            Some(current) => EpochAdmit::Older { current },
        }
    }
}
