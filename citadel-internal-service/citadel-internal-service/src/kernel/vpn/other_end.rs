//! The other end of a connection that can carry an account's VPN: the workspace's server, over the
//! session itself, or a peer. Where a VPN server is named by a number alone, the workspace's own is
//! [`OWN_SERVER`], which no account has.

use citadel_io::egress::Use;

/// The workspace's own server, where a VPN server is named by its account.
pub(crate) const OWN_SERVER: u64 = 0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum OtherEnd {
    Server,
    Peer(u64),
}

impl OtherEnd {
    /// The one a VPN server's number names.
    pub(crate) fn of(server: u64) -> Self {
        match server {
            OWN_SERVER => Self::Server,
            peer => Self::Peer(peer),
        }
    }

    /// The peer it is; `None` for the workspace's server, which the session is connected to as it is.
    pub(crate) fn peer(self) -> Option<u64> {
        match self {
            Self::Server => None,
            Self::Peer(peer) => Some(peer),
        }
    }

    /// What account `cid`'s own connection to it is for.
    pub(crate) fn link_of(self, cid: u64) -> Use {
        match self {
            Self::Server => Use::Server { cid },
            Self::Peer(peer_cid) => Use::Peer {
                session_cid: cid,
                peer_cid,
            },
        }
    }
}
