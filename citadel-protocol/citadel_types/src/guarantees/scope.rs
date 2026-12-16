//! How long a sequence guarantee lasts: the lifetime it is scoped to.
//!
//! A thing that is ordered and reliable is so *for its own lifetime*. A TCP connection is
//! ordered and reliable until it dies; something that holds a connection is not thereby ordered
//! and reliable after that connection dies. The scopes name the three lifetimes in the stack:
//!
//! - [`Connection`]: one carrier (a socket, a stream, a channel), until it ends.
//! - [`Process`]: a layer inside one process that keeps a sequence across the deaths of the
//!   connections under it (resumption, migration, routing), until the layer itself ends.
//! - [`Durable`]: a layer that keeps a sequence across restarts of either end (a write-ahead
//!   log, as ILM keeps).
//!
//! The order is `Connection < Process < Durable`, and a guarantee at one scope holds at every
//! lower one. The only way up is a lifting layer (see [`super::guarantees!`]'s `lift`): it maps
//! "instances of a thing with G at scope s" to "G at scope s + 1", so each [`Scope`] names the
//! scope a lift needs beneath it as [`Scope::Below`].

mod sealed {
    pub trait Sealed {}
}

/// A [`Scope`] as a runtime value, for a [`super::GuaranteeSet`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Reach {
    /// For the life of one connection.
    Connection = 1,
    /// Across connections, for the life of the layer that holds them, inside one process.
    Process = 2,
    /// Across restarts of either end.
    Durable = 3,
}

impl Reach {
    /// The reach a lifting layer gives over something with this reach: one step up, and
    /// [`Reach::Durable`] stays where it is.
    pub const fn lifted(self) -> Reach {
        match self {
            Reach::Connection => Reach::Process,
            Reach::Process | Reach::Durable => Reach::Durable,
        }
    }

    /// Whether a guarantee with this reach also holds at `other`.
    pub const fn covers(self, other: Reach) -> bool {
        self as u8 >= other as u8
    }
}

/// A lifetime a sequence guarantee is scoped to. Sealed: the three below are all there are.
pub trait Scope: sealed::Sealed + 'static {
    /// This scope as a runtime value.
    const REACH: Reach;
    /// What a lifting layer needs beneath it to give this scope. [`Connection`]'s is itself:
    /// a lift over a connection-scoped thing is still connection-scoped while one connection
    /// lives.
    type Below: Scope;
}

/// For the life of one connection. Type-level only.
pub enum Connection {}
/// Across connections, inside one process. Type-level only.
pub enum Process {}
/// Across restarts of either end. Type-level only.
pub enum Durable {}

impl sealed::Sealed for Connection {}
impl sealed::Sealed for Process {}
impl sealed::Sealed for Durable {}

impl Scope for Connection {
    const REACH: Reach = Reach::Connection;
    type Below = Connection;
}

impl Scope for Process {
    const REACH: Reach = Reach::Process;
    type Below = Connection;
}

impl Scope for Durable {
    const REACH: Reach = Reach::Durable;
    type Below = Process;
}
