//! `system`: randomness (`random`) and the time (`clock`). Both answer at once.

use crate::call_now;
use citadel_app_sdk_types::calls::{ClockNow, RandomBytes, UnixTime};
use citadel_app_sdk_types::Refused;

pub use citadel_app_sdk_types::calls::system::RANDOM_MAX_BYTES;

/// `len` bytes from the host's cryptographic generator, at most [`RANDOM_MAX_BYTES`].
pub fn random_bytes(len: u32) -> Result<Vec<u8>, Refused> {
    call_now(&RandomBytes { len }).map(|b| b.bytes.0)
}

/// Milliseconds since 1970 by this computer's clock, and its time zone's distance from UTC.
pub fn now() -> Result<UnixTime, Refused> {
    call_now(&ClockNow {})
}
