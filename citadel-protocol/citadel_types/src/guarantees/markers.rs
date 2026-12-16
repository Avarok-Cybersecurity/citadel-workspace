//! The marker traits. Each is a promise about the frames a receiver gets relative to what the
//! sender submitted, and each is implemented only through [`crate::guarantees!`], which emits
//! the type's [`Guaranteed::SET`] from the same line.

use super::scope::{Connection, Durable as DurableScope, Process, Scope};
use super::set::GuaranteeSet;

#[doc(hidden)]
pub mod __private {
    /// Implemented only by [`crate::guarantees!`]. A marker impl written by hand fails for want
    /// of it, so every guarantee claim is one macro line a reviewer can find.
    pub trait Sealed {}
}

/// A type that carries guarantees: the root of every marker, holding them as a runtime value.
pub trait Guaranteed: __private::Sealed {
    /// The guarantees this type carries, emitted from the same line as its marker impls.
    const SET: GuaranteeSet;
}

// ---- Content: what arrives, relative to what was sent -------------------------------------------

/// Random corruption of a delivered frame is detected and the frame discarded, never delivered.
pub trait Checksum: Guaranteed {}

/// A frame is delivered whole or not at all: message boundaries are kept, and a write takes the
/// whole frame or fails. A byte stream is not `Framed`; a length prefix written with a
/// whole-write loop over it is.
pub trait Framed: Guaranteed {}

/// No frame is delivered twice, for the lifetime `S`.
pub trait AtMostOnce<S: Scope>: Guaranteed {}

/// Frames are delivered in the order they were sent, for the lifetime `S`. Without
/// [`Reliable`], a frame may be missing; one is never delivered out of order.
pub trait Ordered<S: Scope>: Guaranteed {}

/// Everything sent arrives, or the carrier ends and reports why, for the lifetime `S`. Loss is
/// never silent: no hole is left in a sequence that carries on. (TCP's real promise.) An
/// undetected corruption would be a silent loss, so it implies [`Checksum`].
pub trait Reliable<S: Scope>: Checksum {}

// ---- Security: what an attacker cannot do -------------------------------------------------------

/// No one without the keys reads a frame's content.
pub trait Confidential: Guaranteed {}

/// Integrity and origin of every frame, header included, are checked before it is delivered.
/// Authenticated content was not corrupted either, so it implies [`Checksum`].
pub trait Authenticated: Checksum {}

/// A recorded frame replayed is refused. `WINDOW` is how far behind the newest accepted frame
/// an unseen one may still arrive; anything older is refused as if replayed.
pub trait ReplayProtected: Authenticated + AtMostOnce<Connection> {
    /// The replay window, in packets.
    const WINDOW: u64;
}

/// A key compromised now does not open traffic sealed under keys already retired.
pub trait ForwardSecret: Confidential {
    /// How many key versions are kept at once; traffic under any of them stays readable to a
    /// later compromise until they are retired.
    const RETAINED_EPOCHS: u32;
}

/// Every key agreement is post-quantum (ML-KEM): there is no classical-only path.
pub trait PostQuantum: Confidential {}

/// The peer's long-term identity is authenticated with a post-quantum signature on the key
/// exchange.
pub trait PqPeerAuthenticated: Authenticated {}

/// Each message is signed by the sender's long-lived identity key, so the receiver can show a
/// third party who sent it. Nothing in the SDK provides this yet: per-packet signatures, where
/// they run, use keys that are ephemeral per ratchet and bound to no identity.
pub trait NonRepudiable: PqPeerAuthenticated {}

// ---- Base shapes ---------------------------------------------------------------------------------

/// TCP's guarantees, for the lifetime `S`: ordered, reliable, no duplicates. A byte stream or a
/// message stream; add [`Framed`] for the latter.
pub trait StreamLike<S: Scope = Connection>: Ordered<S> + Reliable<S> + AtMostOnce<S> {}
impl<T: Ordered<S> + Reliable<S> + AtMostOnce<S>, S: Scope> StreamLike<S> for T {}

/// `T` in the ILM > X > T picture: one connection, TCP-like while it lives.
pub trait ConnectionStream: StreamLike<Connection> {}
impl<T: StreamLike<Connection>> ConnectionStream for T {}

/// `X`: TCP-like across the deaths of the connections it holds, while this process runs.
pub trait ProcessStream: StreamLike<Process> {}
impl<T: StreamLike<Process>> ProcessStream for T {}

/// ILM: TCP-like across restarts of either end.
pub trait DurableStream: StreamLike<DurableScope> {}
impl<T: StreamLike<DurableScope>> DurableStream for T {}

/// UDP's guarantee: each frame arrives whole or not at all. Nothing about order, arrival or
/// corruption: raw IPv4 UDP's checksum is optional and never verified by us, so a datagram
/// carrier is not [`Checksum`] unless something above it checks (the session's AEAD does).
pub trait DatagramLike: Framed {}
impl<T: Framed> DatagramLike for T {}
