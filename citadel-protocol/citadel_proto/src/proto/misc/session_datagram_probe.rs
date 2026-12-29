//! The full-size proof a WebTransport session's datagrams give before they carry a channel.
//!
//! A browser's stated datagram limit is not believed (`browser_datagrams`), so a client takes its
//! session's datagrams only once one of the full budget has crossed to its server and come back.
//! The server answers probes from its SYN_ACK until the client's SUCCESS; the client tries for
//! `PROBE_DEADLINE`, one every `PROBE_INTERVAL`, so a probe lost early does not cost the path.
//! Unanswered, the client keeps the punch or the reliable path, and says so in its SUCCESS.

use super::udp_internal_interface::SessionDatagrams;
use crate::proto::packet_processor::preconnect_datagrams::{
    is_probe, probe, PROBE_DEADLINE, PROBE_ECHO_LIMIT, PROBE_INTERVAL,
};
use citadel_io::time::{sleep, timeout, Instant};
use citadel_io::tokio::sync::oneshot;

/// What one probe found.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Proof {
    /// The probe came back.
    Echoed,
    /// Nothing came back within `PROBE_DEADLINE`.
    Unanswered,
    /// The session the datagrams belong to has ended: no probe can cross them again.
    Closed,
}

/// The client: whether a full-size probe sent on `datagrams` came back within the deadline.
pub(crate) async fn proven(datagrams: &SessionDatagrams) -> bool {
    probe_once(datagrams).await == Proof::Echoed
}

/// The client after a heal: probes until one comes back, for as long as a server answers probes
/// after its own adopt, which may come after this end's. Ends at once if the session ends: a
/// later heal replaced it.
pub(crate) async fn probe_until_taken(datagrams: SessionDatagrams) -> Option<SessionDatagrams> {
    let deadline = Instant::now() + PROBE_ECHO_LIMIT;
    while Instant::now() < deadline {
        match probe_once(&datagrams).await {
            Proof::Echoed => return Some(datagrams),
            Proof::Unanswered => {}
            Proof::Closed => return None,
        }
    }
    log::warn!(target: "citadel", "The healed link's datagrams did not answer a full-size probe; staying on the stream");
    None
}

/// The client: one full-size probe on `datagrams`, resent every `PROBE_INTERVAL` until it comes
/// back or `PROBE_DEADLINE` passes.
pub(crate) async fn probe_once(datagrams: &SessionDatagrams) -> Proof {
    let nonce = citadel_io::time::SystemTime::now()
        .duration_since(citadel_io::time::UNIX_EPOCH)
        .map(|since| since.as_nanos() as u64)
        .unwrap_or_default();
    let probe = probe(nonce);
    let deadline = Instant::now() + PROBE_DEADLINE;
    // One read in flight across the resends, so an echo that lands between two is not lost.
    let mut reading = Box::pin(datagrams.recv_raw());
    loop {
        if !datagrams.send_raw(&probe) {
            return Proof::Closed;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Proof::Unanswered;
        }
        match timeout(PROBE_INTERVAL.min(left), &mut reading).await {
            Ok(Some(echo)) if echo == probe => return Proof::Echoed,
            Ok(Some(_)) => reading = Box::pin(datagrams.recv_raw()),
            Ok(None) => return Proof::Closed,
            Err(_) => {}
        }
    }
}

/// The server after a heal: answers probes until the client's first channel datagram says it
/// took these datagrams, and hands them back; `None` once the session they belong to ends.
pub(crate) async fn echo_until_taken(datagrams: SessionDatagrams) -> Option<SessionDatagrams> {
    loop {
        let datagram = datagrams.recv_raw().await?;
        if !is_probe(&datagram) {
            return Some(datagrams);
        }
        let _ = datagrams.send_raw(&datagram);
    }
}

/// The server: sends each probe back as it came, until `stop`, or `PROBE_ECHO_LIMIT`.
pub(crate) async fn echo(datagrams: SessionDatagrams, stop: oneshot::Receiver<()>) {
    let answer = async {
        while let Some(datagram) = datagrams.recv_raw().await {
            if is_probe(&datagram) {
                let _ = datagrams.send_raw(&datagram);
            }
        }
    };
    citadel_io::tokio::select! {
        _ = stop => {}
        _ = sleep(PROBE_ECHO_LIMIT) => {}
        _ = answer => {}
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "session_datagram_probe_tests.rs"]
mod tests;
