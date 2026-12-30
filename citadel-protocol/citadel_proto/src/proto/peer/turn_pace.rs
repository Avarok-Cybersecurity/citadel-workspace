//! How fast an end opens a relayed path ([`super::turn_p2p`]).

use std::sync::Arc;
use std::time::Duration;

use citadel_wire::exports::tokio_rustls::rustls;
use citadel_wire::udp_traversal::turn_relay::{TransportOrder, RECOVERING_STAGGER, STAGGER};

/// How long opening a relayed path waits for what may never answer.
#[derive(Clone, Copy)]
pub(crate) struct Pace {
    /// The head start each TURN server has over the next.
    pub(super) stagger: Duration,
    /// How long a STUN server may take to show that UDP works here.
    pub(super) udp_answer: Duration,
    /// How many STUN servers are asked for that, one after the other.
    pub(super) udp_servers: usize,
}

impl Pace {
    /// The transports to try first; an end that asks no STUN server has done with UDP.
    pub(super) fn order(&self) -> TransportOrder {
        match self.udp_servers {
            0 => TransportOrder::StreamFirst,
            _ => TransportOrder::UdpFirst,
        }
    }
}

/// How this end sets out to open a relayed path.
pub(crate) struct Dial {
    pub(crate) tls: Arc<rustls::ClientConfig>,
    pub(crate) pace: Pace,
}

/// For a connection that carries its messages meanwhile.
pub(crate) const OPENING: Pace = Pace {
    stagger: STAGGER,
    udp_answer: Duration::from_millis(1500),
    udp_servers: usize::MAX,
};

/// For a route in use that this device's network change killed: a call is silent until the next
/// one stands. UDP taken for blocked by mistake costs a relay more, not the route.
pub(crate) const RECOVERING: Pace = Pace {
    stagger: RECOVERING_STAGGER,
    udp_answer: Duration::from_millis(400),
    udp_servers: 1,
};

/// For an end that does without UDP, reaching a relay of its own over TCP or TLS: each end of a
/// spare beside a route that sends UDP, and one that has just found its UDP goes nowhere.
pub(crate) const WITHOUT_UDP: Pace = Pace {
    udp_servers: 0,
    ..OPENING
};

/// How a connection's relay stage opens its path, given whether its punch found no UDP here.
pub(crate) fn opening(no_udp_here: bool) -> Pace {
    match no_udp_here {
        true => WITHOUT_UDP,
        false => OPENING,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_end_that_found_no_udp_asks_for_none_and_starts_with_streams() {
        let (without, with) = (opening(true), opening(false));
        assert_eq!(without.order(), TransportOrder::StreamFirst);
        assert_eq!(without.udp_servers, 0);
        assert_eq!(with.order(), TransportOrder::UdpFirst);
        assert!(with.udp_servers > 0);
    }
}
