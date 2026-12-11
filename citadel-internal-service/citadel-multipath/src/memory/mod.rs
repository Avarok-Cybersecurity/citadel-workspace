//! Real, in-memory implementations of every trait: links whose health the
//! caller controls, a server with directory, forwarding and mailbox, and stores.
//! Single-threaded, like the browser.

mod crypto;
mod link;
mod mailbox;
mod server;
mod server_path;
mod store;

pub use crypto::{key_of, MemCrypto};
pub use link::{pair, LinkControl, MemError, MemLink};
pub use mailbox::{AnyKey, MemDeviceMailbox, MemMailbox};
pub use server::{MemServer, MemServerPath};
pub use store::{MemAccountState, MemClock, MemEnv, MemOutboxStore};
