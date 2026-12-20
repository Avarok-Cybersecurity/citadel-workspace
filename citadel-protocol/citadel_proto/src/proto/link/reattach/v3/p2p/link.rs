//! A P2P link and its two chains (P2P.md §2): each end resumes by the chain its peer issued, named
//! by [`LinkName::P2p`] with that end as the resumer.

use crate::proto::link::reattach::v3::wire::{LinkName, Side};
use crate::proto::peer::p2p_seal_binding::P2pSealContext;
use crate::proto::remote::Ticket;

/// A P2P link: the virtual connection a signed key exchange made, by the ids that exchange agreed
/// and that its keys are derived from (`peer::p2p_seal_binding`).
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct P2pLink {
    pub(crate) initiator: u64,
    pub(crate) responder: u64,
    pub(crate) connection: u128,
}

impl P2pLink {
    /// The link a key exchange under `context` made.
    pub(crate) fn of(context: &P2pSealContext) -> Self {
        Self {
            initiator: context.initiator,
            responder: context.responder,
            connection: context.connection.0,
        }
    }

    /// The context the link's keys were exchanged under.
    pub(crate) fn context(&self) -> P2pSealContext {
        P2pSealContext {
            initiator: self.initiator,
            responder: self.responder,
            connection: Ticket(self.connection),
        }
    }

    /// The link's ids, as its chain's secret is exported under them (`chain::exported_for_pair`).
    pub(crate) fn ids(&self) -> [u8; 32] {
        let mut ids = [0u8; 32];
        ids[..8].copy_from_slice(&self.initiator.to_be_bytes());
        ids[8..16].copy_from_slice(&self.responder.to_be_bytes());
        ids[16..].copy_from_slice(&self.connection.to_be_bytes());
        ids
    }

    /// The chain `resumer` resumes this link by, which the other end issued.
    pub(crate) fn chain(&self, resumer: Side) -> LinkName {
        LinkName::P2p {
            initiator: self.initiator,
            responder: self.responder,
            connection: self.connection,
            resumer,
        }
    }
}
