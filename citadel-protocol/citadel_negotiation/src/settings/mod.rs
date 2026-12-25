//! The settings this crate negotiates. Each is its own file with its own merge-law tests.

mod datagram_pair;
mod key_profile;
mod media;
mod transfer_mode;

pub use datagram_pair::{DatagramPair, DATAGRAM_PAIR_NONCE_HEX_CHARS, MAX_RELAY_ID_CHARS};
pub use key_profile::KeyProfile;
pub use media::{MediaTransport, MediaTransportKind};
pub use transfer_mode::TransferMode;
