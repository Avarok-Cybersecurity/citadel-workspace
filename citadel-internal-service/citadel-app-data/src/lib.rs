//! Files and databases for Citadel apps.
//!
//! - [`fs`]: `std::fs`-like functions as one trait, [`fs::Filesystem`], over a private folder
//!   ([`fs::KvFs`]), a shared folder ([`shared::Volume`]) or, in a native program, the real disk
//!   (`fs::Disk`). The same code works on each.
//! - [`shared`]: a folder every member of an app's topic holds a copy of.
//! - `lattice` (feature `lattice`): LatticeDB over any of them.
//!
//! Pure over [`fs::Kv`]: the guest SDK implements it with the host's `storage` calls, so nothing
//! here knows how a host is reached.

mod blob;
pub mod fs;
#[cfg(feature = "lattice")]
pub mod lattice;
mod send;
pub mod shared;

pub use send::{MaybeSend, MaybeSync};
