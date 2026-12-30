//! What an application asks and learns of a connection's moves: the order its two ends agreed,
//! draining a route, and the standby kept for it.

use citadel_types::proto::{DrainReason, StageOrders};
use citadel_wire::udp_traversal::turn_relay::TurnRelayIdentity;

use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};

impl P2pPathCell {
    /// The stage order this connection's two ends agreed at their key exchange, from what each
    /// signed: `None` when either end predates it or either stage was unsigned (the connection
    /// then keeps the server-stamped order and makes no sideways moves).
    pub fn stage_orders(&self) -> Option<StageOrders> {
        self.move_slot().orders()
    }

    /// Whether this connection resumes by proof (reattach v3): both ends signed their key
    /// exchange, are at protocol 0.12.16 (`P2P_RESUME_SINCE`) or later, and exchanged their resumption offers. A new
    /// route then joins the live connection by one signed proof, relayed or direct.
    pub fn resumes_by_proof(&self) -> bool {
        self.move_slot().resume.lock().is_some()
    }

    /// How many new routes the peer has joined to this connection by proof: the index of the
    /// chain this end issued it. `None` when the connection does not resume by proof.
    pub fn routes_joined_by_proof(&self) -> Option<u64> {
        self.move_slot().resume.lock().as_ref()?.issued_current()
    }

    /// Takes the current P2P route out of service while it still works (a relay shutting down,
    /// a cap reached, a policy change): the selection moves each class off it, make-before-break,
    /// when a sideways move can be carried out. A drain of a path the route has already left is
    /// forgotten.
    pub fn drain(&self, reason: DrainReason) {
        let path = self.get();
        if path != P2pPath::ServerRelay {
            *self.move_slot().draining.lock() = Some((path, reason));
            self.select_slot().nudge();
        }
    }

    /// Drains whatever rides `relay`, by the name its application gave it: the current route,
    /// when this end allocated it on that relay ([`Self::drain`]), and the warm standby, which
    /// is then released rather than kept or promoted. `true` when either rode it. A relay this
    /// end did not allocate on is drained by the peer that did.
    pub fn drain_relay(&self, relay: &TurnRelayIdentity, reason: DrainReason) -> bool {
        let current = self.get() == P2pPath::Turn && self.relay().as_ref() == Some(relay);
        if current {
            self.drain(reason);
        }
        let standby = self.standby_slot().drain_if_on(relay, reason);
        current || standby
    }

    /// The path of the warm standby route, kept open and carrying nothing while a call holds
    /// the connection, if one is kept: a lost route is replaced by it at once.
    pub fn warm_standby(&self) -> Option<P2pPath> {
        self.standby_slot().leg()
    }
}
