//! Guarantees as types: what each transport and layer promises, stated so the compiler checks
//! that a layer gets what it relies on.
//!
//! The traits live here; the labels live beside the types they describe, in the crates that own
//! them (`citadel_wire`, `citadel_proto`), each written as one [`crate::guarantees!`] line.
//!
//! # The families
//!
//! - **Content**: [`Checksum`], [`Framed`], [`AtMostOnce`], [`Ordered`], [`Reliable`], with the
//!   base shapes [`StreamLike`] (TCP's guarantees) and [`DatagramLike`] (UDP's).
//! - **Security**: [`Confidential`], [`Authenticated`] (implies [`Checksum`]),
//!   [`ReplayProtected`] (with its window), [`ForwardSecret`] (with the key versions it keeps),
//!   [`PostQuantum`], [`PqPeerAuthenticated`], [`NonRepudiable`] (claimed by nothing yet; see
//!   [`SigningMode`]).
//! - **Over time**: [`Resumable`], [`Migratable`], [`RouteSelecting`], [`LivenessBounded`],
//!   [`Durable`], [`Wakeable`], each shaped by a pure policy with no defaults.
//!
//! # Scopes: ILM > X > T
//!
//! `AtMostOnce`, `Ordered` and `Reliable` hold *for a lifetime* ([`scope`]):
//!
//! ```text
//!   ILM (Durable)  orders and delivers the instances of X, across restarts of either end
//!    └─ X (Process) orders and delivers the instances of T, across T's deaths, while X lives
//!        └─ T (Connection)  ordered and reliable for its own lifetime only
//! ```
//!
//! A type that holds a `T: Reliable<Connection>` gains nothing at [`scope::Process`] by holding
//! it. Only a layer labelled with `lift` is reliable one scope above what it holds, and nothing
//! lifts a guarantee its inner type lacks: raw UDP is not reliable at any scope.
//!
//! ```
//! use citadel_types::guarantees;
//! use citadel_types::guarantees::{scope, Reliable};
//! pub struct Tcp;
//! pub struct Resuming<C>(C);
//! guarantees! {
//!     Tcp => Checksum, Ordered, Reliable, AtMostOnce;
//!     Resuming<C> where [C] => over C: keep(Checksum) lift(Ordered, Reliable, AtMostOnce) add();
//! }
//! fn across_connections<T: Reliable<scope::Process>>() {}
//! across_connections::<Resuming<Tcp>>();
//! // across_connections::<Tcp>(); // does not compile: Tcp is reliable for one connection only
//! ```

mod label;
mod markers;
mod nature;
pub mod scope;
mod set;
mod signing;

#[doc(hidden)]
pub use markers::__private;
pub use markers::{
    AtMostOnce, Authenticated, Checksum, Confidential, ConnectionStream, DatagramLike,
    DurableStream, ForwardSecret, Framed, Guaranteed, NonRepudiable, Ordered, PostQuantum,
    PqPeerAuthenticated, ProcessStream, Reliable, ReplayProtected, StreamLike,
};
pub use nature::{
    Backoff, DeliveryPolicy, Durable, LivenessBounded, LivenessPolicy, Migratable, MigrationPolicy,
    Quorum, Resumable, ResumePolicy, RoutePolicy, RouteSelecting, UnplannedLoss, WakePolicy,
    Wakeable,
};
pub use scope::Reach;
pub use set::{Guarantee, GuaranteeSet};
pub use signing::{
    BestEffort, PacketSigning, Perfect, SigningMode, SignsPackets, Unsigned,
    DEFAULT_PACKETS_PER_SIGNATURE,
};

/// Fails const evaluation, and so the build, when a journal could resend more frames than the
/// replay window of the channel it resends into still accepts: those resent frames would be
/// refused as replays. Call it in a `const` item beside the journal's bound.
///
/// ```compile_fail
/// # use citadel_types::guarantees;
/// # use citadel_types::guarantees::assert_journal_fits;
/// # pub struct Session;
/// # guarantees! { Session => Checksum, AtMostOnce, Authenticated, ReplayProtected(WINDOW = 1024); }
/// const _: () = assert_journal_fits::<Session>(8192); // the latent 8192-over-1024 bug
/// ```
pub const fn assert_journal_fits<C: ReplayProtected>(max_frames: u64) {
    assert!(
        max_frames <= C::WINDOW,
        "a journal longer than the replay window resends frames the window refuses"
    );
}

#[cfg(test)]
mod tests;
