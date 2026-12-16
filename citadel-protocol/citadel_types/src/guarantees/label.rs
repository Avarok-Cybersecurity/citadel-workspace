//! [`crate::guarantees!`]: the one way to label a type. Each line emits the marker impls and the
//! type's [`super::Guaranteed::SET`] from the same tokens.

/// Labels types with the guarantees they give, emitting the marker impls and the const
/// [`GuaranteeSet`](crate::guarantees::GuaranteeSet) from one line each.
///
/// A **leaf** is a type that gives its guarantees itself. Sequence guarantees (`Ordered`,
/// `Reliable`, `AtMostOnce`) are then scoped to [`Connection`](crate::guarantees::scope::Connection):
/// a leaf cannot claim more.
///
/// ```
/// # use citadel_types::guarantees;
/// pub struct Tcp;
/// pub struct RawUdp;
/// guarantees! {
///     Tcp => Checksum, Ordered, Reliable, AtMostOnce;
///     RawUdp => Framed;
/// }
/// ```
///
/// A **wrapper** over an inner type `keep`s guarantees as the inner has them, `lift`s sequence
/// guarantees one scope above the inner's (it keeps them across the inner's deaths), and `add`s
/// its own. Generics go in `where [..]` after the type, without a trailing comma.
///
/// ```
/// # use citadel_types::guarantees;
/// # pub struct Tcp;
/// # guarantees! { Tcp => Checksum, Ordered, Reliable, AtMostOnce; }
/// pub struct Resuming<C>(C);
/// guarantees! {
///     Resuming<C> where [C] => over C: keep(Checksum) lift(Ordered, Reliable, AtMostOnce) add();
/// }
/// fn process_scoped<T: guarantees::ProcessStream>() {}
/// process_scoped::<Resuming<Tcp>>();
/// ```
///
/// `ReplayProtected(WINDOW = n)` and `ForwardSecret(RETAINED_EPOCHS = n)` carry their quantity.
/// `NonRepudiable(signed_by = M)` holds only where the signing mode `M` signs
/// ([`SignsPackets`](crate::guarantees::SignsPackets)); a bare `NonRepudiable` always holds.
#[macro_export]
macro_rules! guarantees {
    () => {};
    ($ty:ty $(where [$($gen:tt)*])? => over $inner:ty:
        keep($($k:ident),* $(,)?) lift($($l:ident),* $(,)?) add($($a:ident $(($($aarg:tt)*))?),* $(,)?);
        $($rest:tt)*) => {
        impl<$($($gen)*)?> $crate::guarantees::__private::Sealed for $ty {}
        impl<$($($gen)*)?> $crate::guarantees::Guaranteed for $ty where $inner: $crate::guarantees::Guaranteed {
            const SET: $crate::guarantees::GuaranteeSet = {
                let inner = <$inner as $crate::guarantees::Guaranteed>::SET;
                let set = $crate::guarantees::GuaranteeSet::EMPTY;
                $(let set = set.keep(inner, $crate::guarantees::Guarantee::$k);)*
                $(let set = set.lift(inner, $crate::__guarantee_sequence!($l));)*
                $(let set = $crate::__guarantee_set!(set; $a $(($($aarg)*))?);)*
                set
            };
        }
        $crate::__guarantee_each!(keep [$($($gen)*)?] $ty; [$inner]; $($k),*);
        $crate::__guarantee_each!(lift [$($($gen)*)?] $ty; [$inner]; $($l),*);
        $crate::__guarantee_each!(impl [$($($gen)*)?] $ty; [$inner: $crate::guarantees::Guaranteed,]; $($a $(($($aarg)*))?),*);
        $crate::guarantees!($($rest)*);
    };
    ($ty:ty $(where [$($gen:tt)*])? => $($g:ident $(($($arg:tt)*))?),+ $(,)?; $($rest:tt)*) => {
        impl<$($($gen)*)?> $crate::guarantees::__private::Sealed for $ty {}
        impl<$($($gen)*)?> $crate::guarantees::Guaranteed for $ty {
            const SET: $crate::guarantees::GuaranteeSet = {
                let set = $crate::guarantees::GuaranteeSet::EMPTY;
                $(let set = $crate::__guarantee_set!(set; $g $(($($arg)*))?);)+
                set
            };
        }
        $crate::__guarantee_each!(impl [$($($gen)*)?] $ty; []; $($g $(($($arg)*))?),+);
        $crate::guarantees!($($rest)*);
    };
}

/// Emits one impl per item, one item at a time (the type's generics cannot be repeated per item).
#[doc(hidden)]
#[macro_export]
macro_rules! __guarantee_each {
    (@one impl [$($gen:tt)*] $ty:ty; $ctx:tt; $($item:tt)*) => {
        $crate::__guarantee_impl!([$($gen)*] $ty; $ctx; $($item)*);
    };
    (@one keep [$($gen:tt)*] $ty:ty; [$inner:ty]; $($item:tt)*) => {
        $crate::__guarantee_keep!([$($gen)*] $ty; $inner; $($item)*);
    };
    (@one lift [$($gen:tt)*] $ty:ty; [$inner:ty]; $($item:tt)*) => {
        $crate::__guarantee_lift!([$($gen)*] $ty; $inner; $($item)*);
    };
    ($kind:ident [$($gen:tt)*] $ty:ty; $ctx:tt;) => {};
    ($kind:ident [$($gen:tt)*] $ty:ty; $ctx:tt; $g:ident $(($($arg:tt)*))? $(, $($rest:tt)*)?) => {
        $crate::__guarantee_each!(@one $kind [$($gen)*] $ty; $ctx; $g $(($($arg)*))?);
        $crate::__guarantee_each!($kind [$($gen)*] $ty; $ctx; $($($rest)*)?);
    };
}

/// One guarantee into a set expression. Names outside this list are refused here.
#[doc(hidden)]
#[macro_export]
macro_rules! __guarantee_set {
    ($set:ident; ReplayProtected(WINDOW = $w:expr)) => {
        $set.with_replay_window($w)
    };
    ($set:ident; ForwardSecret(RETAINED_EPOCHS = $n:expr)) => {
        $set.with_retained_epochs($n)
    };
    ($set:ident; NonRepudiable(signed_by = $m:ty)) => {
        if <$m as $crate::guarantees::PacketSigning>::PACKETS_PER_SIGNATURE.is_some() {
            $set.with($crate::guarantees::Guarantee::NonRepudiable)
        } else {
            $set
        }
    };
    ($set:ident; $g:ident) => {
        $set.with($crate::__guarantee_plain!($g))
    };
}

/// A guarantee that carries no quantity, by name; any other name fails to match.
#[doc(hidden)]
#[macro_export]
macro_rules! __guarantee_plain {
    (Checksum) => {
        $crate::guarantees::Guarantee::Checksum
    };
    (Framed) => {
        $crate::guarantees::Guarantee::Framed
    };
    (Confidential) => {
        $crate::guarantees::Guarantee::Confidential
    };
    (Authenticated) => {
        $crate::guarantees::Guarantee::Authenticated
    };
    (PostQuantum) => {
        $crate::guarantees::Guarantee::PostQuantum
    };
    (PqPeerAuthenticated) => {
        $crate::guarantees::Guarantee::PqPeerAuthenticated
    };
    (NonRepudiable) => {
        $crate::guarantees::Guarantee::NonRepudiable
    };
    ($g:ident) => {
        $crate::__guarantee_sequence!($g)
    };
}

/// A sequence guarantee (scoped by lifetime), by name; any other name fails to match.
#[doc(hidden)]
#[macro_export]
macro_rules! __guarantee_sequence {
    (AtMostOnce) => {
        $crate::guarantees::Guarantee::AtMostOnce
    };
    (Ordered) => {
        $crate::guarantees::Guarantee::Ordered
    };
    (Reliable) => {
        $crate::guarantees::Guarantee::Reliable
    };
}

/// The marker impl of one guarantee a type gives itself, at `Connection` scope if scoped.
#[doc(hidden)]
#[macro_export]
macro_rules! __guarantee_impl {
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; ReplayProtected(WINDOW = $v:expr)) => {
        impl<$($gen)*> $crate::guarantees::ReplayProtected for $ty where $($w)* {
            const WINDOW: u64 = $v;
        }
    };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; ForwardSecret(RETAINED_EPOCHS = $v:expr)) => {
        impl<$($gen)*> $crate::guarantees::ForwardSecret for $ty where $($w)* {
            const RETAINED_EPOCHS: u32 = $v;
        }
    };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; NonRepudiable(signed_by = $m:ty)) => {
        impl<$($gen)*> $crate::guarantees::NonRepudiable for $ty
        where $($w)* $m: $crate::guarantees::SignsPackets {}
    };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; AtMostOnce) => { $crate::__guarantee_impl!(@at_connection [$($gen)*] $ty; [$($w)*]; AtMostOnce); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; Ordered) => { $crate::__guarantee_impl!(@at_connection [$($gen)*] $ty; [$($w)*]; Ordered); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; Reliable) => { $crate::__guarantee_impl!(@at_connection [$($gen)*] $ty; [$($w)*]; Reliable); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; Checksum) => { $crate::__guarantee_impl!(@plain [$($gen)*] $ty; [$($w)*]; Checksum); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; Framed) => { $crate::__guarantee_impl!(@plain [$($gen)*] $ty; [$($w)*]; Framed); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; Confidential) => { $crate::__guarantee_impl!(@plain [$($gen)*] $ty; [$($w)*]; Confidential); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; Authenticated) => { $crate::__guarantee_impl!(@plain [$($gen)*] $ty; [$($w)*]; Authenticated); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; PostQuantum) => { $crate::__guarantee_impl!(@plain [$($gen)*] $ty; [$($w)*]; PostQuantum); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; PqPeerAuthenticated) => { $crate::__guarantee_impl!(@plain [$($gen)*] $ty; [$($w)*]; PqPeerAuthenticated); };
    ([$($gen:tt)*] $ty:ty; [$($w:tt)*]; NonRepudiable) => { $crate::__guarantee_impl!(@plain [$($gen)*] $ty; [$($w)*]; NonRepudiable); };
    (@at_connection [$($gen:tt)*] $ty:ty; [$($w:tt)*]; $g:ident) => {
        impl<$($gen)*> $crate::guarantees::$g<$crate::guarantees::scope::Connection> for $ty where $($w)* {}
    };
    (@plain [$($gen:tt)*] $ty:ty; [$($w:tt)*]; $g:ident) => {
        impl<$($gen)*> $crate::guarantees::$g for $ty where $($w)* {}
    };
}

/// A wrapper keeps `g` exactly as its inner type has it.
#[doc(hidden)]
#[macro_export]
macro_rules! __guarantee_keep {
    ([$($gen:tt)*] $ty:ty; $inner:ty; ReplayProtected) => {
        impl<$($gen)*> $crate::guarantees::ReplayProtected for $ty
        where $inner: $crate::guarantees::ReplayProtected {
            const WINDOW: u64 = <$inner as $crate::guarantees::ReplayProtected>::WINDOW;
        }
    };
    ([$($gen:tt)*] $ty:ty; $inner:ty; ForwardSecret) => {
        impl<$($gen)*> $crate::guarantees::ForwardSecret for $ty
        where $inner: $crate::guarantees::ForwardSecret {
            const RETAINED_EPOCHS: u32 = <$inner as $crate::guarantees::ForwardSecret>::RETAINED_EPOCHS;
        }
    };
    ([$($gen:tt)*] $ty:ty; $inner:ty; AtMostOnce) => { $crate::__guarantee_scoped!(keep [$($gen)*] $ty; $inner; AtMostOnce); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; Ordered) => { $crate::__guarantee_scoped!(keep [$($gen)*] $ty; $inner; Ordered); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; Reliable) => { $crate::__guarantee_scoped!(keep [$($gen)*] $ty; $inner; Reliable); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; Checksum) => { $crate::__guarantee_keep!(@plain [$($gen)*] $ty; $inner; Checksum); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; Framed) => { $crate::__guarantee_keep!(@plain [$($gen)*] $ty; $inner; Framed); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; Confidential) => { $crate::__guarantee_keep!(@plain [$($gen)*] $ty; $inner; Confidential); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; Authenticated) => { $crate::__guarantee_keep!(@plain [$($gen)*] $ty; $inner; Authenticated); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; PostQuantum) => { $crate::__guarantee_keep!(@plain [$($gen)*] $ty; $inner; PostQuantum); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; PqPeerAuthenticated) => { $crate::__guarantee_keep!(@plain [$($gen)*] $ty; $inner; PqPeerAuthenticated); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; NonRepudiable) => { $crate::__guarantee_keep!(@plain [$($gen)*] $ty; $inner; NonRepudiable); };
    (@plain [$($gen:tt)*] $ty:ty; $inner:ty; $g:ident) => {
        impl<$($gen)*> $crate::guarantees::$g for $ty where $inner: $crate::guarantees::$g {}
    };
}

/// A wrapper lifts the sequence guarantee `g`: it holds at scope `S` when the inner type holds it
/// at `S::Below`, one scope down.
#[doc(hidden)]
#[macro_export]
macro_rules! __guarantee_lift {
    ([$($gen:tt)*] $ty:ty; $inner:ty; AtMostOnce) => { $crate::__guarantee_scoped!(lift [$($gen)*] $ty; $inner; AtMostOnce); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; Ordered) => { $crate::__guarantee_scoped!(lift [$($gen)*] $ty; $inner; Ordered); };
    ([$($gen:tt)*] $ty:ty; $inner:ty; Reliable) => { $crate::__guarantee_scoped!(lift [$($gen)*] $ty; $inner; Reliable); };
}

#[doc(hidden)]
#[macro_export]
macro_rules! __guarantee_scoped {
    (keep [$($gen:tt)*] $ty:ty; $inner:ty; $g:ident) => {
        impl<GuaranteeScope: $crate::guarantees::scope::Scope, $($gen)*> $crate::guarantees::$g<GuaranteeScope>
            for $ty where $inner: $crate::guarantees::$g<GuaranteeScope> {}
    };
    (lift [$($gen:tt)*] $ty:ty; $inner:ty; $g:ident) => {
        impl<GuaranteeScope: $crate::guarantees::scope::Scope, $($gen)*> $crate::guarantees::$g<GuaranteeScope>
            for $ty where $inner: $crate::guarantees::$g<<GuaranteeScope as $crate::guarantees::scope::Scope>::Below> {}
    };
}
