//! Dialling a server whose name resolves to several addresses (plan 18.3): IPv6 first, IPv4
//! joining after the family policy's head start, or at once if every IPv6 address fails; the first
//! to connect carries the session. A network whose IPv6 goes nowhere costs the head start and
//! nothing more. Within a family the addresses are tried in the order the resolver gave them.
//!
//! Pure over the dial: the platform supplies it, and the tests run in-process on paused time.

use super::route_race::{head_start_race, Leg};
use citadel_types::proto::Family;
use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::time::Duration;

/// Connects to the first of `addrs` that answers, IPv6 with `ipv6_head_start` over IPv4.
pub(crate) async fn dial_families<S, Dial, Fut>(
    addrs: &[SocketAddr],
    ipv6_head_start: Duration,
    dial: Dial,
) -> io::Result<(S, SocketAddr)>
where
    Dial: Fn(SocketAddr) -> Fut,
    Fut: Future<Output = io::Result<S>>,
{
    let (v6, v4): (Vec<_>, Vec<_>) = addrs
        .iter()
        .copied()
        .partition(|addr| Family::of(addr) == Family::V6);
    let dial = &dial;
    match (v6.is_empty(), v4.is_empty()) {
        (true, true) => Err(io::Error::new(
            io::ErrorKind::AddrNotAvailable,
            "the server's name resolved to no address",
        )),
        (false, true) => in_turn(&v6, dial).await,
        (true, false) => in_turn(&v4, dial).await,
        (false, false) => {
            let raced = head_start_race(in_turn(&v6, dial), || in_turn(&v4, dial), ipv6_head_start);
            match raced.await {
                Ok((connected, Leg::First | Leg::Second)) => Ok(connected),
                Err((v6_error, v4_error)) => Err(io::Error::new(
                    v4_error.kind(),
                    format!("IPv6 failed ({v6_error}) and so did IPv4 ({v4_error})"),
                )),
            }
        }
    }
}

/// Each of `addrs` in turn until one connects; the last error when none does.
async fn in_turn<S, Dial, Fut>(addrs: &[SocketAddr], dial: &Dial) -> io::Result<(S, SocketAddr)>
where
    Dial: Fn(SocketAddr) -> Fut,
    Fut: Future<Output = io::Result<S>>,
{
    let mut last = io::Error::new(io::ErrorKind::AddrNotAvailable, "no address to dial");
    for addr in addrs {
        match dial(*addr).await {
            Ok(stream) => return Ok((stream, *addr)),
            Err(err) => last = err,
        }
    }
    Err(last)
}

#[cfg(test)]
#[path = "family_race_tests.rs"]
mod tests;
