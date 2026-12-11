//! `citadel-multipath` over the agent's existing SDK channels.
//!
//! A peer channel becomes a `PeerPath`, and the C2S channel a `ServerPath` that speaks the
//! workspace server's forwarding, directory and mailbox operations (`C2sServerPath`). The C2S
//! reader hands a session's server-operation frames to its attached path (`c2s_demux`). A device
//! is the CID with the device id its session signed in as (`ConnectSuccess::device`).

mod account_state;
mod admission;
mod c2s_demux;
mod channel_link;
pub(crate) mod device_crypto;
mod identities;
pub mod live;
mod mailbox_key;
mod outbox_store;
mod rate_limited;
mod sdk;
mod server_path;

#[cfg(test)]
mod c2s_demux_tests;
#[cfg(test)]
mod outbox_store_tests;
#[cfg(test)]
mod rate_limited_tests;
#[cfg(test)]
mod server_path_key_size_tests;
#[cfg(test)]
mod server_path_messenger_tests;
#[cfg(test)]
mod server_path_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod wake_expiry_tests;

pub use admission::serve_revocations;
pub(crate) use c2s_demux::{ServerFrameRoutes, SessionLinkStatus, SERVER_FRAMES_HELD};
pub use channel_link::{ChannelError, ChannelLink, FrameSender, HealthProbe};
pub use live::{MessengerConfig, AGENT_MESSENGER};
pub use rate_limited::{IoSleeper, RateLimitBackoff, Sleeper};
pub use sdk::{health_of, peer_path, PathStatusProbe, PeerChannelPath, SystemClock};
pub use server_path::{C2sError, C2sServerPath};
