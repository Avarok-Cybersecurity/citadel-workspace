//! The relays' resolved addresses, per host, for as long as each answer stands
//! (`RelayIpTiming`). A snapshot never waits on a lookup: it shows what is known, starts a
//! lookup when none stands, and the session's view is looked at again when it lands.

use super::origin::RelayPlace;
use super::relay_ips::{literal, ordered, resolve_within, HostResolver, Lookup, RelayIpTiming};
use crate::kernel::peer_paths::PeerPaths;
use crate::rt::time::Instant;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;

struct Entry {
    known: Option<Lookup>,
    stands_until: Option<Instant>,
    in_flight: bool,
}

pub(crate) struct RelayIpCache {
    resolver: Arc<dyn HostResolver>,
    timing: RelayIpTiming,
    entries: Mutex<HashMap<String, Entry>>,
}

impl RelayIpCache {
    pub(crate) fn new(resolver: Arc<dyn HostResolver>, timing: RelayIpTiming) -> Self {
        Self {
            resolver,
            timing,
            entries: Mutex::new(HashMap::new()),
        }
    }

    /// What is known of `host` at `now`, and whether a lookup must start: none stands and none
    /// is in flight. A `true` counts the lookup in flight, so one host has one at a time. A
    /// lapsed answer is still shown while its refresh runs.
    pub(crate) fn read(&self, host: &str, now: Instant) -> (Option<Vec<String>>, bool) {
        let mut entries = self.entries.lock();
        let entry = entries.entry(host.to_owned()).or_insert(Entry {
            known: None,
            stands_until: None,
            in_flight: false,
        });
        let lapsed = entry.stands_until.is_none_or(|until| now >= until);
        let start = lapsed && !entry.in_flight;
        entry.in_flight |= start;
        let ips = match &entry.known {
            Some(Lookup::Resolved(ips)) => Some(ips.clone()),
            Some(Lookup::Unresolved) | None => None,
        };
        (ips, start)
    }

    /// A lookup of `host` landed at `now`.
    pub(crate) fn record(&self, host: &str, lookup: Lookup, now: Instant) {
        let stands = match lookup {
            Lookup::Resolved(_) => self.timing.resolved_for,
            Lookup::Unresolved => self.timing.unresolved_for,
        };
        let entry = Entry {
            known: Some(lookup),
            stands_until: Some(now + stands),
            in_flight: false,
        };
        self.entries.lock().insert(host.to_owned(), entry);
    }

    /// `host`'s addresses as known now; `None` while pending or after a failure. Starts a lookup
    /// when none stands, and calls `landed` once it has been recorded.
    pub(crate) fn ips(
        self: &Arc<Self>,
        host: &str,
        landed: impl FnOnce() + Send + 'static,
    ) -> Option<Vec<String>> {
        if let Some(ip) = literal(host) {
            return Some(ordered(vec![ip]));
        }
        let (ips, start) = self.read(host, Instant::now());
        if start {
            let cache = self.clone();
            let host = host.to_owned();
            crate::telemetry::span::spawn_in_current_span(async move {
                let within = cache.timing.within;
                let lookup = resolve_within(cache.resolver.as_ref(), &host, within).await;
                cache.record(&host, lookup, Instant::now());
                landed();
            });
        }
        ips
    }

    /// `place` with its host's addresses as known now (`ips`).
    pub(crate) fn placed(
        self: &Arc<Self>,
        mut place: RelayPlace,
        landed: impl FnOnce() + Send + 'static,
    ) -> RelayPlace {
        if let Some(host) = place.address.as_deref() {
            place.ips = self.ips(host, landed);
        }
        place
    }
}

/// How `cid`'s snapshot places its relays: each with its addresses as known now, and a lookup
/// that lands looks at the session's view again.
pub(crate) fn placer<'a>(
    cache: &'a Arc<RelayIpCache>,
    paths: &'a Arc<PeerPaths>,
    cid: u64,
) -> impl Fn(RelayPlace) -> RelayPlace + 'a {
    move |place| {
        let paths = paths.clone();
        cache.placed(place, move || paths.topology.wake(cid))
    }
}

#[cfg(test)]
#[path = "relay_ip_cache_tests.rs"]
mod tests;
