//! Wake notices: one member wakes another's devices (docs/plans/wake-notifications.md §4).
//!
//! - `config`: `[wake]`, required.
//! - `rules`: whether a notice is sent, pure.
//! - `prefs`: the recipient's rule, and its default.
//! - `notice`: notice v2, signed per device with `signer`'s ML-DSA-44 wake key.
//! - `sender`: the host capability that delivers it.
//! - `live`: the same wake, told to the recipient's live agent sessions.
//!
//! The link a notice opens is `kernel::wake_links`'s.

pub mod config;
pub mod live;
pub mod notice;
pub mod prefs;
pub mod rules;
pub mod sender;
pub mod signer;

#[cfg(test)]
mod config_tests;
#[cfg(test)]
mod notice_tests;
#[cfg(test)]
mod rules_tests;
#[cfg(test)]
pub(crate) mod test_support;
