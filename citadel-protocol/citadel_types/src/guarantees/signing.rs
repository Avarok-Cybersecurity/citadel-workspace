//! How a session signs its packets with the sender's identity key: the mode that decides whether
//! it is [`NonRepudiable`](super::NonRepudiable). Types only; no session signs yet.
//!
//! A session generic over its mode `M` is labelled `NonRepudiable(signed_by = M)` in
//! [`crate::guarantees!`], which implements the marker only where `M: SignsPackets`: a session
//! that signs nothing cannot be passed where non-repudiation is required.

mod sealed {
    pub trait Sealed {}
}

/// How many packets one signature covers in [`SigningMode::BestEffort`].
///
/// Chosen from cost, not taste. An ML-DSA-65 signature costs on the order of 100-300 µs to make
/// and 3,309 bytes on the wire; sealing one packet costs about 3 µs. Signing every packet would
/// multiply the per-packet CPU cost by 30-100 and add 3.3 KB to each. Amortised over N packets,
/// the signature adds about 150 µs / (N × 3 µs) of CPU and 3,309 / N bytes per packet: at 1,024,
/// under 5 % of the sealing cost and about 3 bytes per packet, while a peer that stops early
/// leaves at most 1,023 packets covered only by the signature at close. The hash chain that
/// links packets to the signature is paid per packet and is not amortised (one hash each).
pub const DEFAULT_PACKETS_PER_SIGNATURE: usize = 1024;

/// How a session signs packets with the sender's long-lived ML-DSA identity key.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum SigningMode<const N: usize = DEFAULT_PACKETS_PER_SIGNATURE> {
    /// Every packet signed.
    Perfect,
    /// Packets linked by a hash chain; the chain's head signed every `N` packets and at close.
    BestEffort,
    /// Nothing signed with an identity key: today's behaviour, and the owner's chosen default.
    #[default]
    None,
}

impl<const N: usize> SigningMode<N> {
    /// Packets covered by one signature, or `None` when nothing is signed.
    pub const fn packets_per_signature(self) -> Option<usize> {
        assert!(N > 0, "a signature must cover at least one packet");
        match self {
            SigningMode::Perfect => Some(1),
            SigningMode::BestEffort => Some(N),
            SigningMode::None => None,
        }
    }
}

/// A [`SigningMode`] as a type, for a session generic over it.
pub trait PacketSigning: sealed::Sealed + 'static {
    /// This mode's value.
    const PACKETS_PER_SIGNATURE: Option<usize>;
}

/// A mode that signs: the bound under which a session is [`NonRepudiable`](super::NonRepudiable).
pub trait SignsPackets: PacketSigning {}

/// [`SigningMode::Perfect`] as a type.
pub enum Perfect {}
/// [`SigningMode::BestEffort`] as a type.
pub enum BestEffort<const N: usize = DEFAULT_PACKETS_PER_SIGNATURE> {}
/// [`SigningMode::None`] as a type.
pub enum Unsigned {}

impl sealed::Sealed for Perfect {}
impl<const N: usize> sealed::Sealed for BestEffort<N> {}
impl sealed::Sealed for Unsigned {}

impl PacketSigning for Perfect {
    const PACKETS_PER_SIGNATURE: Option<usize> = SigningMode::<1>::Perfect.packets_per_signature();
}
impl<const N: usize> PacketSigning for BestEffort<N> {
    const PACKETS_PER_SIGNATURE: Option<usize> =
        SigningMode::<N>::BestEffort.packets_per_signature();
}
impl PacketSigning for Unsigned {
    const PACKETS_PER_SIGNATURE: Option<usize> = SigningMode::<1>::None.packets_per_signature();
}

impl SignsPackets for Perfect {}
impl<const N: usize> SignsPackets for BestEffort<N> {}
