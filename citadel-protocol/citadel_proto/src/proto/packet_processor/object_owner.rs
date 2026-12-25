//! Whose object a store, a pull or a delete concerns: always the account that sent it.
//!
//! The sender is the session a packet arrived on or, for a packet from a peer, the peer whose keys
//! opened it. A file header also names an account in its payload, twice (its connection and the
//! object's metadata). Those are only compared with the sender. All three requests take the account
//! from here, and with it the path the object is stored at, the account its transfer is reported
//! for (which the application checks permissions against) and the record kept beside it.
//!
//! The payload's account stays on the wire for older receivers. It is only compared: a header that
//! names another account is refused. A sender names itself in both places.

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::session::CitadelSession;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::{VirtualConnectionType, VirtualObjectMetadata};

/// The authenticated sender of an object request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ObjectSender {
    /// The other end of this C2S session, whose account is `session_cid`.
    Session { session_cid: u64 },
    /// `peer_cid`, over its connection to this node's `local_cid`.
    Peer { peer_cid: u64, local_cid: u64 },
}

impl ObjectSender {
    /// The sender of a packet that `session` has already opened. `None` before it is signed in.
    pub(crate) fn of_packet<R: Ratchet, T: PlatformOps>(
        session: &CitadelSession<R, T>,
        proxy_cid_info: Option<(u64, u64)>,
    ) -> Option<Self> {
        Self::of(session.session_cid.get(), proxy_cid_info)
    }

    /// `peer` is `check_proxy`'s (sender, recipient) of a packet between peers. Its sender picked
    /// the keys that opened the packet, so it is the peer that holds them.
    fn of(session_cid: Option<u64>, peer: Option<(u64, u64)>) -> Option<Self> {
        let session_cid = session_cid?;
        Some(match peer {
            Some((peer_cid, _this_node)) => Self::Peer {
                peer_cid,
                local_cid: session_cid,
            },
            None => Self::Session { session_cid },
        })
    }

    /// The account whose object it is.
    pub(crate) fn cid(&self) -> u64 {
        match self {
            Self::Session { session_cid } => *session_cid,
            Self::Peer { peer_cid, .. } => *peer_cid,
        }
    }

    /// The connection, as its sender names it.
    pub(crate) fn connection(&self) -> VirtualConnectionType {
        match *self {
            Self::Session { session_cid } => {
                VirtualConnectionType::LocalGroupServer { session_cid }
            }
            Self::Peer {
                peer_cid,
                local_cid,
            } => VirtualConnectionType::LocalGroupPeer {
                session_cid: peer_cid,
                peer_cid: local_cid,
            },
        }
    }

    /// The connection, as this node names it.
    pub(crate) fn reply_connection(&self) -> VirtualConnectionType {
        match *self {
            Self::Session { session_cid } => {
                VirtualConnectionType::LocalGroupServer { session_cid }
            }
            Self::Peer {
                peer_cid,
                local_cid,
            } => VirtualConnectionType::LocalGroupPeer {
                session_cid: local_cid,
                peer_cid,
            },
        }
    }

    /// The other end, as this node's records of outbound transfers name it.
    pub(crate) fn counterpart(&self) -> u64 {
        match self {
            Self::Session { .. } => C2S_IDENTITY_CID,
            Self::Peer { peer_cid, .. } => *peer_cid,
        }
    }

    /// The object a file header declares, as this sender's; `None` if the header names another
    /// account anywhere.
    pub(crate) fn object(
        &self,
        named_connection: VirtualConnectionType,
        mut metadata: VirtualObjectMetadata,
    ) -> Option<VirtualObjectMetadata> {
        let cid = self.cid();
        let named = if metadata.cid != cid {
            Some(("metadata", metadata.cid))
        } else if named_connection != self.connection() {
            Some(("connection", named_connection.get_session_cid()))
        } else {
            None
        };
        if let Some((part, named)) = named {
            log::warn!(target: "citadel", "Dropping RE-VFS store: {part} names {named}, session authenticated as {cid}");
            return None;
        }
        metadata.author = cid.to_string();
        Some(metadata)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_types::proto::TransferType;

    const HERE: u64 = 10;
    const PEER: u64 = 20;
    const OTHER: u64 = 77;

    fn naming(cid: u64) -> VirtualObjectMetadata {
        VirtualObjectMetadata {
            name: "a.txt".into(),
            date_created: String::new(),
            author: cid.to_string(),
            plaintext_length: 3,
            group_count: 1,
            object_id: 5u128.into(),
            cid,
            transfer_type: TransferType::FileTransfer,
        }
    }

    #[test]
    fn a_sessions_object_is_its_own_and_names_no_other() {
        let sender = ObjectSender::of(Some(HERE), None).unwrap();
        let connection = VirtualConnectionType::LocalGroupServer { session_cid: HERE };
        assert_eq!(sender.connection(), connection);
        assert_eq!(sender.reply_connection(), connection);
        assert_eq!(sender.object(connection, naming(HERE)).unwrap().cid, HERE);
        let anothers = VirtualConnectionType::LocalGroupServer { session_cid: OTHER };
        assert!(sender.object(connection, naming(OTHER)).is_none());
        assert!(sender.object(anothers, naming(HERE)).is_none());
        assert!(sender.object(anothers, naming(OTHER)).is_none());
    }

    #[test]
    fn a_peers_object_is_its_own_and_names_no_other() {
        let sender = ObjectSender::of(Some(HERE), Some((PEER, HERE))).unwrap();
        let connection = VirtualConnectionType::LocalGroupPeer {
            session_cid: PEER,
            peer_cid: HERE,
        };
        assert_eq!(sender.connection(), connection);
        assert_eq!(sender.object(connection, naming(PEER)).unwrap().cid, PEER);
        let anothers = VirtualConnectionType::LocalGroupPeer {
            session_cid: OTHER,
            peer_cid: HERE,
        };
        assert!(sender.object(connection, naming(OTHER)).is_none());
        assert!(sender.object(anothers, naming(PEER)).is_none());
        // Its own server's connection is not the peer's to name either.
        let servers = VirtualConnectionType::LocalGroupServer { session_cid: PEER };
        assert!(sender.object(servers, naming(PEER)).is_none());
        assert_eq!(
            sender.reply_connection(),
            VirtualConnectionType::LocalGroupPeer {
                session_cid: HERE,
                peer_cid: PEER,
            }
        );
    }

    #[test]
    fn there_is_no_sender_before_the_session_is_signed_in() {
        assert_eq!(ObjectSender::of(None, None), None);
        assert_eq!(ObjectSender::of(None, Some((PEER, HERE))), None);
    }
}
