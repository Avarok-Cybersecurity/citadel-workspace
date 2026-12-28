//! A folder the members of a topic share: [`Volume`].
//!
//! Every member keeps a whole copy on their own machine and reads and writes that, online or not.
//! Changes travel between members on the app's topic, which the host encrypts end to end between
//! the members who installed and allowed it; the server passes messages it cannot read and keeps
//! none, so **two members' copies meet when both have the app open at the same time**.
//!
//! - Someone else's change arrives as an [`Event`].
//! - Two people changing one file loses neither version: one keeps the name, the other is beside
//!   it as `notes (conflict from bob 1a2b3c4d).md`. Removing or renaming either settles it.
//! - A file is deleted by removing it, never by being missing from someone's copy; a change made
//!   while someone else deleted the file wins.
//! - Every member may change everything. Who made a change is as the member who passed it on says:
//!   good for showing a name, not for deciding what someone may do.
//!
//! It is a [`crate::fs::Filesystem`], so code written for the private folder works on it.
//!
//! ```
//! use citadel_app_data::fs::{Filesystem, MemKv};
//! use citadel_app_data::shared::{Event, Limits, Link, Volume};
//! use std::io::Result;
//!
//! /// The guest SDK's is the app's topic.
//! #[derive(Clone, Default)]
//! struct Wire(std::sync::Arc<std::sync::Mutex<Vec<Vec<u8>>>>);
//! impl Link for Wire {
//!     fn publish(&self, message: Vec<u8>) -> Result<()> {
//!         self.0.lock().unwrap().push(message);
//!         Ok(())
//!     }
//! }
//!
//! # #[tokio::main(flavor = "current_thread")] async fn main() -> Result<()> {
//! let limits = Limits::for_topic(16_384, 4);
//! let alice = Volume::open(MemKv::default(), "team", "alice", limits).await?;
//! let bob = Volume::open(MemKv::default(), "team", "bob", limits).await?;
//! alice.write("plan.md", "ship it").await?;
//!
//! let wire = Wire::default();
//! alice.tick(&wire, 0).await?;
//! let mut events = Vec::new();
//! for message in wire.0.lock().unwrap().drain(..) {
//!     events.extend(bob.receive("alice", &message).await?);
//! }
//! assert_eq!(events, [Event::Changed { path: "plan.md".into(), by: "alice".into() }]);
//! assert_eq!(bob.read_to_string("plan.md").await?, "ship it");
//! # Ok(()) }
//! ```

mod exchange;
mod files;
mod limits;
mod replica;
mod sending;
#[cfg(test)]
mod tests;
mod version;
mod view;
mod volume;
mod wire;

pub use limits::Limits;
pub use sending::Link;
pub use volume::{Event, Volume};
pub use wire::MIN_MESSAGE_BYTES;
