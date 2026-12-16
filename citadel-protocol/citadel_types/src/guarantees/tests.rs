//! The algebra's positive cases (each compiles only if it holds) and the check that every label's
//! `SET` agrees with its marker impls. The negative cases are trybuild tests in `tests/ui/`.

use super::scope::{Connection, Durable as DurableScope, Process};
use super::*;
use crate::guarantees;

pub struct Tcp;
pub struct RawUdp;
pub struct QuicDatagram;
pub struct OrderedLossy;
pub struct Session<M>(M);
/// X: resumption/migration over connections.
pub struct Resuming<C>(C);
/// ILM: a write-ahead log over X.
pub struct Logged<C>(C);
/// A wrapper that keeps what it holds and lifts nothing.
pub struct Holder<C>(C);

guarantees! {
    Tcp => Checksum, Ordered, Reliable, AtMostOnce;
    RawUdp => Framed;
    QuicDatagram => Checksum, Framed, AtMostOnce;
    OrderedLossy => Checksum, Framed, Ordered;
    Session<M> where [M: PacketSigning] => Checksum, Framed, AtMostOnce, Confidential, Authenticated,
        ReplayProtected(WINDOW = 65_536), ForwardSecret(RETAINED_EPOCHS = 32), PostQuantum,
        PqPeerAuthenticated, NonRepudiable(signed_by = M);
    Resuming<C> where [C] => over C: keep(Checksum, Framed) lift(Ordered, Reliable, AtMostOnce) add();
    Logged<C> where [C] => over C: keep(Checksum, Framed) lift(Ordered, Reliable, AtMostOnce) add();
    Holder<C> where [C] => over C: keep(Checksum, Framed, Ordered, Reliable, AtMostOnce) lift() add();
}

/// Each marker of `$t`, probed by autoref: true where the impl exists.
macro_rules! probed {
    ($t:ty) => {{
        use std::marker::PhantomData;
        struct Probe<T>(PhantomData<T>);
        macro_rules! has {
            ($name:ident, $bound:path) => {{
                #[allow(dead_code)] // One of the two is never called: that is the probe.
                trait Yes {
                    fn $name(&self) -> bool {
                        true
                    }
                }
                impl<T: $bound> Yes for Probe<T> {}
                #[allow(dead_code)]
                trait No {
                    fn $name(&self) -> bool {
                        false
                    }
                }
                impl<T> No for &Probe<T> {}
                (&Probe::<$t>(PhantomData)).$name()
            }};
        }
        let reach = |c: bool, p: bool, d: bool| match (c, p, d) {
            (_, _, true) => Some(Reach::Durable),
            (_, true, _) => Some(Reach::Process),
            (true, _, _) => Some(Reach::Connection),
            _ => None,
        };
        (
            [
                has!(checksum, Checksum),
                has!(framed, Framed),
                has!(confidential, Confidential),
                has!(authenticated, Authenticated),
                has!(replay, ReplayProtected),
                has!(forward_secret, ForwardSecret),
                has!(post_quantum, PostQuantum),
                has!(pq_peer, PqPeerAuthenticated),
                has!(non_repudiable, NonRepudiable),
            ],
            [
                reach(
                    has!(amo_c, AtMostOnce<Connection>),
                    has!(amo_p, AtMostOnce<Process>),
                    has!(amo_d, AtMostOnce<DurableScope>),
                ),
                reach(
                    has!(ord_c, Ordered<Connection>),
                    has!(ord_p, Ordered<Process>),
                    has!(ord_d, Ordered<DurableScope>),
                ),
                reach(
                    has!(rel_c, Reliable<Connection>),
                    has!(rel_p, Reliable<Process>),
                    has!(rel_d, Reliable<DurableScope>),
                ),
            ],
        )
    }};
}

/// The same shape read from a `GuaranteeSet`.
fn from_set(set: GuaranteeSet) -> ([bool; 9], [Option<Reach>; 3]) {
    use Guarantee::*;
    let flags = [
        Checksum,
        Framed,
        Confidential,
        Authenticated,
        ReplayProtected,
        ForwardSecret,
        PostQuantum,
        PqPeerAuthenticated,
        NonRepudiable,
    ];
    (
        flags.map(|g| set.has(g)),
        [AtMostOnce, Ordered, Reliable].map(|g| set.reach(g)),
    )
}

macro_rules! assert_set_matches_markers {
    ($($t:ty),+ $(,)?) => {$(
        assert_eq!(probed!($t), from_set(<$t as Guaranteed>::SET), "{}", stringify!($t));
    )+};
}

#[test]
fn every_set_agrees_with_its_marker_impls() {
    assert_set_matches_markers!(
        Tcp,
        RawUdp,
        QuicDatagram,
        OrderedLossy,
        Session<Unsigned>,
        Session<Perfect>,
        Session<BestEffort>,
        Resuming<Tcp>,
        Resuming<RawUdp>,
        Resuming<OrderedLossy>,
        Logged<Resuming<Tcp>>,
        Logged<Tcp>,
        Holder<Tcp>,
        Holder<Resuming<Tcp>>,
    );
}

fn connection_stream<T: ConnectionStream>() {}
fn process_stream<T: ProcessStream>() {}
fn durable_stream<T: DurableStream>() {}
fn ordered_at<S: scope::Scope, T: Ordered<S>>() {}
fn non_repudiable<T: NonRepudiable>() {}

#[test]
fn ilm_over_x_over_t_compiles_at_each_scope() {
    connection_stream::<Tcp>();
    process_stream::<Resuming<Tcp>>();
    durable_stream::<Logged<Resuming<Tcp>>>();
    // A guarantee at a wider scope holds at every narrower one.
    connection_stream::<Resuming<Tcp>>();
    connection_stream::<Logged<Resuming<Tcp>>>();
    process_stream::<Logged<Resuming<Tcp>>>();
    // A holder keeps what it holds, at the scope it was.
    process_stream::<Holder<Resuming<Tcp>>>();
}

#[test]
fn ordered_without_reliable_is_allowed_and_lifts_alone() {
    ordered_at::<Connection, OrderedLossy>();
    ordered_at::<Process, Resuming<OrderedLossy>>();
    let set = <Resuming<OrderedLossy> as Guaranteed>::SET;
    assert_eq!(set.reach(Guarantee::Ordered), Some(Reach::Process));
    assert_eq!(set.reach(Guarantee::Reliable), None);
}

#[test]
fn only_a_signing_mode_is_non_repudiable() {
    non_repudiable::<Session<Perfect>>();
    non_repudiable::<Session<BestEffort>>();
    assert!(!<Session<Unsigned> as Guaranteed>::SET.has(Guarantee::NonRepudiable));
    assert_eq!(
        SigningMode::<DEFAULT_PACKETS_PER_SIGNATURE>::default(),
        SigningMode::None
    );
    assert_eq!(Perfect::PACKETS_PER_SIGNATURE, Some(1));
    assert_eq!(
        BestEffort::<DEFAULT_PACKETS_PER_SIGNATURE>::PACKETS_PER_SIGNATURE,
        Some(1024)
    );
    assert_eq!(Unsigned::PACKETS_PER_SIGNATURE, None);
}

#[test]
fn quantities_ride_in_the_set_and_through_a_keep() {
    let set = <Session<Unsigned> as Guaranteed>::SET;
    assert_eq!(set.replay_window(), Some(65_536));
    assert_eq!(set.retained_epochs(), Some(32));
    assert_eq!(<Session<Unsigned> as ReplayProtected>::WINDOW, 65_536);
    assert_eq!(<Tcp as Guaranteed>::SET.replay_window(), None);
}

#[test]
fn raw_udp_reaches_no_sequence_guarantee_even_lifted() {
    for set in [
        <RawUdp as Guaranteed>::SET,
        <Resuming<RawUdp> as Guaranteed>::SET,
    ] {
        assert!(!set.has(Guarantee::Reliable) && !set.has(Guarantee::Checksum));
        assert!(!set.holds_at(Guarantee::Ordered, Reach::Connection));
    }
    assert!(<Resuming<RawUdp> as Guaranteed>::SET.has(Guarantee::Framed));
}

#[test]
fn a_journal_within_the_window_passes() {
    const _: () = assert_journal_fits::<Session<Unsigned>>(8192);
    const _: () = assert_journal_fits::<Session<Unsigned>>(65_536);
}
