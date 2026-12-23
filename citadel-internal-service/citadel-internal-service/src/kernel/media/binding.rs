//! What a media session is attached to: the peer connection its channel is of, and which of
//! this agent's sessions with the peer it is.
//!
//! A session used to be whatever halves it was handed. Nothing recorded whose they were, so
//! nothing could notice a session left on a connection the peer was no longer reached by, and
//! nothing could be told to a window about which session an answer or a close was for.
//! docs/plans/connection-identity-2-invariants.md, A2.

use super::tagged_offer::{belongs, OfConnection};
use citadel_internal_service_types::MediaBinding;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Binding {
    pub connection: OfConnection,
    /// The peer's `media_generation` when the session was installed.
    pub generation: u64,
}

impl Binding {
    /// Whether the session's channel is of the connection the peer is reached by now.
    pub fn is_on(&self, current: OfConnection) -> bool {
        belongs(self.connection, current)
    }

    /// As a window is told it. The connection is written as hex: it is compared, never computed
    /// with, and is the same text at the peer's end.
    pub fn wire(&self) -> MediaBinding {
        MediaBinding {
            peer_connection: self.connection.map(|ticket| format!("{:032x}", ticket.0)),
            generation: self.generation,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_sdk::prelude::Ticket;

    #[test]
    fn both_ends_write_one_connection_the_same_way() {
        let here = Binding {
            connection: Some(Ticket(0xfeed)),
            generation: 3,
        };
        let there = Binding {
            connection: Some(Ticket(0xfeed)),
            generation: 41,
        };
        assert_eq!(here.wire().peer_connection, there.wire().peer_connection);
        assert_eq!(
            here.wire().peer_connection.as_deref(),
            Some("0000000000000000000000000000feed")
        );
        assert_ne!(
            here.wire().peer_connection,
            Binding {
                connection: Some(Ticket(0xbeef)),
                generation: 3
            }
            .wire()
            .peer_connection
        );
    }

    #[test]
    fn a_session_on_a_replaced_connection_is_not_on_the_current_one() {
        let session = Binding {
            connection: Some(Ticket(1)),
            generation: 0,
        };
        assert!(session.is_on(Some(Ticket(1))));
        assert!(!session.is_on(Some(Ticket(2))));
        assert!(!session.is_on(None));
    }
}
