//! Ends this node holds as a tunnel's endpoint. A frame from a peer is routed by `(peer, tid)`
//! alone, so the same pair can never name both a tunnel this node forwards for that peer and one
//! that peer forwards for this node: an endpoint's end is reserved here before frames for it are
//! accepted, and refused if the table already uses it.

use super::{TunnelEnd, TunnelTable};

impl TunnelTable {
    /// Reserves `end` for this node as an endpoint; false, and nothing reserved, when the table
    /// forwards on it or it is reserved already.
    pub fn reserve(&mut self, end: TunnelEnd) -> bool {
        !self.by_end.contains_key(&end) && self.reserved.insert(end)
    }

    /// Gives `end` back once the endpoint's tunnel has closed.
    pub fn release(&mut self, end: TunnelEnd) {
        let _ = self.reserved.remove(&end);
    }

    pub fn is_reserved(&self, end: TunnelEnd) -> bool {
        self.reserved.contains(&end)
    }
}
