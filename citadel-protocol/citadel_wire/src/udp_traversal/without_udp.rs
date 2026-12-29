//! A punch where an end's UDP goes nowhere, as behind a firewall that passes only TCP. It can
//! succeed only between two ends on one network, where a packet arrives at once or never, so it
//! is tried once and does not wait long for one: whatever carries the pair instead waits for it.
//!
//! Both ends see the same of each other (the NAT types and the addresses STUN servers saw, which
//! a punch exchanges anyway) and so decide alike.

use std::future::Future;
use std::net::SocketAddr;
use std::time::Duration;

use crate::nat_identification::NatType;

/// How long a punch waits for the peer's first packet, across the internet and where an end has
/// no UDP. What follows it, the two ends agreeing on a socket over their server, has the rest of
/// the attempt either way.
pub(crate) const ANSWER_WITHIN: Duration = Duration::from_secs(3);
/// Both ends begin together and a packet crosses one network in milliseconds.
const ANSWER_WITHIN_ONE_NETWORK: Duration = Duration::from_millis(500);

pub(crate) fn answer_within(no_udp: Option<NoUdp>) -> Duration {
    match no_udp {
        Some(_) => ANSWER_WITHIN_ONE_NETWORK,
        None => ANSWER_WITHIN,
    }
}

/// A punch failed where an end has no UDP: another attempt would fare no better.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NoUdp {
    /// This end is one that has none.
    pub here: bool,
}

impl std::fmt::Display for NoUdp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self.here {
            true => "No UDP leaves this network",
            false => "No UDP leaves the peer's network",
        })
    }
}

impl std::error::Error for NoUdp {}

/// What a punch knows of one end.
#[derive(Clone, Copy)]
pub(crate) struct End<'a> {
    pub(crate) nat: &'a NatType,
    /// The addresses STUN servers saw its sockets send from.
    pub(crate) seen: &'a [SocketAddr],
}

impl End<'_> {
    /// Nothing outside answered it: neither the servers that identify a NAT nor any other.
    fn has_no_udp(&self) -> bool {
        self.seen.is_empty() && self.nat.is_unidentified()
    }
}

pub(crate) fn no_udp(here: End<'_>, there: End<'_>) -> Option<NoUdp> {
    let local = here.has_no_udp();
    (local || there.has_no_udp()).then_some(NoUdp { here: local })
}

/// What `identify` finds, unless `any_answer` ends first without one: a STUN server's silence
/// then says at once what the identification would only say at its own, longer, limit.
pub(crate) async fn unless_silent<N, E>(
    identify: impl Future<Output = Result<N, E>>,
    any_answer: impl Future<Output = Option<SocketAddr>>,
    silent: E,
) -> Result<N, E> {
    let silence = async {
        if any_answer.await.is_some() {
            std::future::pending::<()>().await;
        }
    };
    citadel_io::tokio::select! {
        biased;
        identified = identify => identified,
        () = silence => Err(silent),
    }
}

/// How long the servers that were silent while the NAT was identified are asked once more, from
/// the sockets of the punch.
const SECOND_LOOK: Duration = Duration::from_millis(500);

/// The addresses `probe` finds, waiting `SECOND_LOOK` for them where nothing `answered` before.
pub(crate) async fn seen_from(
    answered: bool,
    probe: impl Future<Output = Vec<SocketAddr>>,
) -> Vec<SocketAddr> {
    match answered {
        true => probe.await,
        false => citadel_io::time::timeout(SECOND_LOOK, probe)
            .await
            .unwrap_or_default(),
    }
}

#[cfg(test)]
#[path = "without_udp_tests.rs"]
mod tests;
