//! Why a session was not relayed, and what the browser is told.

/// Every refusal the edge makes. Each one is counted by name (`metrics`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// A host or path this edge does not relay (answered 404).
    NotRelayed,
    /// The edge holds `max_sessions` already (the QUIC handshake is refused).
    AtCapacity,
    /// This client address holds `max_sessions_per_ip` already (the QUIC handshake is refused).
    PerIpCap,
    /// The workspace refused the socket with this HTTP status.
    UpstreamRefused(u16),
    /// The workspace could not be reached in time.
    UpstreamUnreachable,
    /// A pairing token that is malformed, not this relay's, or expired (answered 403).
    PairUnauthorised,
    /// The edge holds `max_pair_sessions` pair sides already.
    PairsFull,
}

/// What the WebTransport CONNECT is answered with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    Forbidden,
    NotFound,
    TooManyRequests,
}

impl Refusal {
    pub fn answer(self) -> Answer {
        match self {
            Refusal::NotRelayed => Answer::NotFound,
            Refusal::PairUnauthorised => Answer::Forbidden,
            Refusal::PairsFull => Answer::TooManyRequests,
            Refusal::AtCapacity | Refusal::PerIpCap => Answer::TooManyRequests,
            Refusal::UpstreamRefused(403) => Answer::Forbidden,
            Refusal::UpstreamRefused(429 | 503) => Answer::TooManyRequests,
            Refusal::UpstreamRefused(_) | Refusal::UpstreamUnreachable => Answer::NotFound,
        }
    }

    /// The metrics label.
    pub fn label(self) -> &'static str {
        match self {
            Refusal::NotRelayed => "not_relayed",
            Refusal::AtCapacity => "at_capacity",
            Refusal::PerIpCap => "per_ip_cap",
            Refusal::UpstreamRefused(_) => "upstream_refused",
            Refusal::UpstreamUnreachable => "upstream_unreachable",
            Refusal::PairUnauthorised => "pair_unauthorised",
            Refusal::PairsFull => "pairs_full",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_workspace_refusal_keeps_its_meaning() {
        assert_eq!(Refusal::UpstreamRefused(403).answer(), Answer::Forbidden);
        assert_eq!(
            Refusal::UpstreamRefused(503).answer(),
            Answer::TooManyRequests
        );
        assert_eq!(Refusal::UpstreamRefused(404).answer(), Answer::NotFound);
        assert_eq!(Refusal::NotRelayed.answer(), Answer::NotFound);
        assert_eq!(Refusal::PerIpCap.answer(), Answer::TooManyRequests);
        assert_eq!(Refusal::PairUnauthorised.answer(), Answer::Forbidden);
        assert_eq!(Refusal::PairsFull.answer(), Answer::TooManyRequests);
    }
}
