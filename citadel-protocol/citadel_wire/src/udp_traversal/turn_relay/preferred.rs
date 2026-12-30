//! Choosing among TURN servers of different priority (owner addition, 2026-12-16): our own relays
//! rank above Cloudflare's unless they are not fast enough.
//!
//! The preferred tier (the lowest `priority` present) is raced alone for the preference's head
//! start; then the rest join, or at once when every preferred server has failed. A preferred
//! allocation always wins once it succeeds. A lower-priority one wins only when the preferred tier
//! has failed, or when the preferred tier has run longer than the lower-priority allocation took
//! plus the margin: that is, the preferred relay is measurably slower. Each attempt's allocation
//! time is kept ([`AllocationSample`]) for the topology graph.

use std::future::Future;
use std::io;
use std::sync::Arc;
use std::time::Duration;

use citadel_io::tokio::time::{sleep, sleep_until, Instant};
use citadel_io::Mutex;
use citadel_types::proto::TurnPreference;

use super::client::TurnAllocation;
use super::config::TurnServerCredential;
use super::race::{interleaved, staggered, TransportOrder};
use super::AllocationSample;

/// The winning allocation and the samples of every attempt that finished before it was chosen.
#[derive(Debug)]
pub struct RankedAllocation {
    pub allocation: TurnAllocation,
    /// The rank of the server the allocation is on: which side of the third-party line it is
    /// (`RelayClass::of_priority`), whatever the server is called.
    pub priority: Option<u8>,
    pub samples: Vec<AllocationSample>,
}

/// Allocates on `servers` as the module documentation says, ranking by priority when
/// `owned_first` (the node's `PathRanking::prefers_owned_relay`), each next server of a tier
/// joining after `stagger`. The error is the preferred
/// tier's first failure, else the other tier's.
pub async fn allocate_ranked(
    servers: &[&TurnServerCredential],
    tls: Option<Arc<rustls::ClientConfig>>,
    order: TransportOrder,
    preference: &TurnPreference,
    owned_first: bool,
    stagger: Duration,
) -> io::Result<RankedAllocation> {
    let samples = Arc::new(Mutex::new(Vec::new()));
    let (preferred, rest) = tiers(servers, owned_first);
    let attempts = |tier: Vec<&TurnServerCredential>| {
        let servers: Vec<TurnServerCredential> =
            interleaved(&tier, order).into_iter().cloned().collect();
        let (tls, samples) = (tls.clone(), samples.clone());
        servers.into_iter().map(move |server| {
            let (tls, samples) = (tls.clone(), samples.clone());
            async move {
                let began = Instant::now();
                let allocated = TurnAllocation::allocate(&server, tls).await;
                if let Err(err) = &allocated {
                    log::warn!(target: "citadel", "[TURN] allocation via {}:{} ({:?}) failed: {err}", server.url.host, server.url.port, server.url.transport);
                }
                let elapsed = began.elapsed();
                samples.lock().push(AllocationSample {
                    relay: server.relay.clone(),
                    priority: server.priority,
                    transport: server.url.transport,
                    elapsed,
                    allocated: allocated.is_ok(),
                });
                allocated.map(|a| ((a, server.priority), elapsed))
            }
        })
    };
    let won = tiered(attempts(preferred), attempts(rest), stagger, preference).await;
    let samples = std::mem::take(&mut *samples.lock());
    won.unwrap_or_else(|| Err(no_server()))
        .map(|(allocation, priority)| RankedAllocation {
            allocation,
            priority,
            samples,
        })
}

/// The preferred tier and the rest, each in configured order. Without `owned_first`, or when
/// every server shares one priority, everything is one tier: a plain race.
fn tiers<'a>(
    servers: &[&'a TurnServerCredential],
    owned_first: bool,
) -> (Vec<&'a TurnServerCredential>, Vec<&'a TurnServerCredential>) {
    let rank = |s: &TurnServerCredential| s.priority.map_or(u16::from(u8::MAX) + 1, u16::from);
    let best = servers.iter().map(|s| rank(s)).min();
    match owned_first {
        true => servers.iter().partition(|s| Some(rank(s)) == best),
        false => (servers.to_vec(), Vec::new()),
    }
}

fn no_server() -> io::Error {
    io::Error::new(
        io::ErrorKind::NotFound,
        "no TURN server with unexpired credentials and an address",
    )
}

/// The rule itself, over any attempts yielding `(value, how long it took)`. `None` when there are
/// no attempts at all.
pub(super) async fn tiered<T, P, R>(
    preferred: impl Iterator<Item = P>,
    rest: impl Iterator<Item = R>,
    stagger: Duration,
    preference: &TurnPreference,
) -> Option<io::Result<T>>
where
    P: Future<Output = io::Result<(T, Duration)>>,
    R: Future<Output = io::Result<(T, Duration)>>,
{
    let began = Instant::now();
    let mut preferred = Some(Box::pin(staggered(preferred, stagger)));
    let mut waiting = Some(rest);
    let mut others = None;
    let (mut preferred_failure, mut other_failure) = (None::<io::Error>, None::<io::Error>);
    let mut held: Option<(T, Instant)> = None;
    let head_start = sleep(preference.preferred_head_start);
    citadel_io::tokio::pin!(head_start);
    let mut any_attempt = false;
    loop {
        if others.is_none() && (preferred.is_none() || head_start.is_elapsed()) {
            if let Some(rest) = waiting.take() {
                others = Some(Box::pin(staggered(rest, stagger)));
            }
        }
        if preferred.is_none() {
            if let Some((won, _)) = held.take() {
                return Some(Ok(won));
            }
            if others.is_none() {
                let failure = preferred_failure.or(other_failure);
                return any_attempt.then(|| Err(failure.unwrap_or_else(no_server)));
            }
        }
        let deadline = held.as_ref().map(|(_, at)| *at);
        citadel_io::tokio::select! {
            done = async { preferred.as_mut().expect("guarded").await }, if preferred.is_some() => {
                preferred = None;
                match done {
                    Some(Ok((won, _))) => return Some(Ok(won)),
                    Some(Err(err)) => {
                        any_attempt = true;
                        preferred_failure = Some(err);
                    }
                    None => {}
                }
            }
            () = &mut head_start, if waiting.is_some() && preferred.is_some() => {}
            done = async { others.as_mut().expect("guarded").await }, if others.is_some() => {
                others = None;
                match done {
                    Some(Ok((won, took))) => {
                        let at = began + took + preference.slower_margin;
                        if preferred.is_none() || Instant::now() >= at {
                            return Some(Ok(won));
                        }
                        held = Some((won, at));
                    }
                    Some(Err(err)) => {
                        any_attempt = true;
                        other_failure = Some(err);
                    }
                    None => {}
                }
            }
            () = async { sleep_until(deadline.expect("guarded")).await }, if deadline.is_some() => {
                return held.map(|(won, _)| Ok(won));
            }
        }
    }
}

#[cfg(test)]
#[path = "preferred_tests.rs"]
mod tests;
