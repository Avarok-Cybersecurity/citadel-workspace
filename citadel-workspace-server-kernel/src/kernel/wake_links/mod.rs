//! Wake links: the secure link a wake notice carries (docs/plans/wake-notifications-flow-and-
//! tests.md §1). The kernel mints one per notice, for its one recipient; nobody can ask for one.
//!
//! It is an ordinary secure link in every way a visitor can see: a 256-bit token, stored as its
//! digest, opened by `SecureLinks::Resolve` with the same single refusal. It differs where its
//! maker would: it is in no member's index, counts against no limit (owner decision W4), and is
//! never one-time, because every device the notice reached must be able to open it.
//!
//! Its lifetime is `[wake]`'s (`kernel::wake_notices::config`); `rules` decides, `mint` stores.

pub mod mint;
pub mod rules;

#[cfg(test)]
mod rules_tests;
#[cfg(test)]
mod store_tests;
