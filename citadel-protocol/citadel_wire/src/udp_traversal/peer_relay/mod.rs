//! An endpoint's side of a tunnel through a volunteer peer (VOLUNTEER-RELAY.md §2.1, §2.4): the
//! pair's own QUIC connection runs over [`PeerRelaySocket`], whose datagrams leave as tunnel
//! frames on the link to the volunteer and arrive from it already demultiplexed.

mod socket;

pub use socket::{PeerRelaySocket, TunnelOutlet, PEER_RELAY_LOCAL_ADDR, PEER_RELAY_REMOTE_ADDR};
