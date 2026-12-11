//! Links: an ordered frame channel and its health, nothing else.
//!
//! Reconnecting, re-punching and rebinding belong to the link (a supervised
//! link swaps the stream underneath and reports `Down` then `Up`). Nothing
//! above this trait knows which transport carries a frame (M8).

use crate::ids::Instant;
use alloc::vec::Vec;
use core::fmt::Debug;

/// One encoded frame. A link delivers it whole or not at all.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frame(pub Vec<u8>);

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum LinkHealth {
    Up {
        rtt_ms: u32,
    },
    /// Carrying traffic, but late or lossy.
    Degraded,
    Down {
        since: Instant,
    },
}

impl LinkHealth {
    pub fn is_up(self) -> bool {
        matches!(self, LinkHealth::Up { .. })
    }
}

pub trait LinkError: Debug {
    /// The link cannot carry anything right now. Anything else is a refusal
    /// of this particular frame or operation.
    fn is_down(&self) -> bool;
}

/// A reliable, ordered frame channel. Every transport implements this.
///
/// "Reliable" is the link's own promise while it stays up; the messenger never
/// relies on it across a drop. A frame handed to a link that then goes down
/// may or may not arrive, and the messenger's outbox is what makes that safe.
pub trait FrameLink {
    type Error: LinkError;
    async fn send(&mut self, frame: Frame) -> Result<(), Self::Error>;
    async fn recv(&mut self) -> Result<Frame, Self::Error>;
    fn health(&self) -> LinkHealth;
}
