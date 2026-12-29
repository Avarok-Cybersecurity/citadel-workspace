//! Whether the network answers the agent's own sockets alone, or a tunnel does everyone else:
//! while the machine's traffic is blocked, with a tunnel or without one (12 §12.3). What the
//! agent asks the system or a web page then is about another network, or about none.

use std::time::Instant;

#[derive(Debug, Default)]
pub struct Restriction {
    tunnel: bool,
    block: Option<Block>,
}

/// A block with no tunnel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Block {
    /// By the helper's clock.
    Until(Instant),
    /// With no clock running, until it is over.
    UntilOver,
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

    pub fn blocked(&mut self, block: Block) {
        self.block = Some(block);
    }

    /// Once nothing of a tunnel's or a block's is left.
    pub fn over(&mut self) {
        *self = Self::default();
    }

    pub fn has_tunnel(&self) -> bool {
        self.tunnel
    }

    pub fn is_on(&self, now: Instant) -> bool {
        self.tunnel
            || match self.block {
                Some(Block::Until(end)) => now < end,
                Some(Block::UntilOver) => true,
                None => false,
            }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    const LEFT: Duration = Duration::from_secs(600);

    #[test]
    fn it_is_on_from_before_a_tunnel_until_nothing_is_left_of_it() {
        let (mut r, now) = (Restriction::default(), Instant::now());
        assert!(!r.is_on(now));
        r.tunnel_begins();
        assert!(r.is_on(now) && r.is_on(now + LEFT), "a tunnel has no clock");
        r.over();
        assert!(!r.is_on(now));
    }

    /// The exit is lost, or the workspace is: the tunnel stops and the block stays.
    #[test]
    fn it_stays_on_when_a_tunnel_gives_way_to_a_block() {
        let (mut r, now) = (Restriction::default(), Instant::now());
        r.tunnel_begins();
        r.blocked(Block::Until(now + LEFT));
        assert!(r.is_on(now));
        r.over();
        assert!(!r.is_on(now));
    }

    #[test]
    fn an_agent_that_starts_again_is_restricted_until_the_blocks_clock_ends() {
        let (mut r, now) = (Restriction::default(), Instant::now());
        r.blocked(Block::Until(now + LEFT));
        assert!(!r.has_tunnel());
        assert!(r.is_on(now) && r.is_on(now + LEFT - Duration::from_millis(1)));
        assert!(!r.is_on(now + LEFT));
        r.blocked(Block::UntilOver);
        assert!(r.is_on(now + LEFT), "its session is back: no clock runs");
        r.over();
        assert!(!r.is_on(now));
    }

    #[test]
    fn a_tunnel_the_helper_refuses_leaves_the_block_it_was_to_replace() {
        let (mut r, now) = (Restriction::default(), Instant::now());
        r.blocked(Block::Until(now + LEFT));
        r.tunnel_begins();
        r.tunnel_refused();
        assert!(r.is_on(now));
        assert!(!r.has_tunnel());

        let mut unblocked = Restriction::default();
        unblocked.tunnel_begins();
        unblocked.tunnel_refused();
        assert!(!unblocked.is_on(now), "nothing was on before it");
    }
}
