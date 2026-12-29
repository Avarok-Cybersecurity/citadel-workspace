//! Whether the network answers the agent's own sockets alone, or a tunnel does everyone else:
//! while the machine's traffic is blocked, with a tunnel or without one (12 §12.3). What the
//! agent asks the system or a web page then is about another network, or about none.

#[derive(Debug, Default)]
pub struct Restriction {
    tunnel: bool,
    /// A block with no tunnel. Nothing but word that it is over ends it.
    block: bool,
}

impl Restriction {
    /// Before a tunnel's first rule exists.
    pub fn tunnel_begins(&mut self) {
        self.tunnel = true;
    }

    /// The helper did not take the tunnel. A block it had is on again.
    pub fn tunnel_refused(&mut self) {
        self.tunnel = false;
    }

    pub fn blocked(&mut self) {
        self.block = true;
    }

    /// Once nothing of a tunnel's or a block's is left.
    pub fn over(&mut self) {
        *self = Self::default();
    }

    pub fn has_tunnel(&self) -> bool {
        self.tunnel
    }

    pub fn is_on(&self) -> bool {
        self.tunnel || self.block
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_is_on_from_before_a_tunnel_until_nothing_is_left_of_it() {
        let mut r = Restriction::default();
        assert!(!r.is_on());
        r.tunnel_begins();
        assert!(r.is_on() && r.has_tunnel());
        r.over();
        assert!(!r.is_on());
    }

    /// The exit is lost, or the workspace is: the tunnel stops and the block stays.
    #[test]
    fn it_stays_on_when_a_tunnel_gives_way_to_a_block() {
        let mut r = Restriction::default();
        r.tunnel_begins();
        r.blocked();
        assert!(r.is_on());
        r.over();
        assert!(!r.is_on());
    }

    #[test]
    fn an_agent_that_starts_again_is_restricted_until_the_block_is_over() {
        let mut r = Restriction::default();
        r.blocked();
        assert!(r.is_on() && !r.has_tunnel());
        r.over();
        assert!(!r.is_on());
    }

    #[test]
    fn a_tunnel_the_helper_refuses_leaves_the_block_it_was_to_replace() {
        let mut r = Restriction::default();
        r.blocked();
        r.tunnel_begins();
        r.tunnel_refused();
        assert!(r.is_on() && !r.has_tunnel());

        let mut unblocked = Restriction::default();
        unblocked.tunnel_begins();
        unblocked.tunnel_refused();
        assert!(!unblocked.is_on(), "nothing was on before it");
    }
}
