//! `system`: what a sandboxed module cannot make for itself. Both ops answer at once.

/// The most one `RandomBytes` may ask for.
pub const RANDOM_MAX_BYTES: u32 = 4096;
/// `Refused::Limit` when a request asks for none, or for more than [`RANDOM_MAX_BYTES`].
pub const LIMIT_RANDOM_BYTES: &str = "random_bytes";

abi_types! {
    /// `len` bytes of the host's cryptographic randomness (capability `random`).
    pub struct RandomBytes {
        pub len: u32,
    }

    /// The computer's clock (capability `clock`); reply `UnixTime`.
    pub struct ClockNow {}

    pub struct UnixTime {
        pub unix_ms: u64,
        /// How far this computer's own time is ahead of UTC, in minutes; behind it, below zero.
        pub offset_min: i32,
    }
}
