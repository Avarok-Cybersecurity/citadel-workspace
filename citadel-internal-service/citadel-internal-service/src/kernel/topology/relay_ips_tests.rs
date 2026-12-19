//! What a relay lookup's outcome means, over a resolver the test holds. The resolver is the one
//! stand-in: it is the network boundary (`SystemResolver` asks the OS), and everything above it
//! is the production code.

use super::{literal, ordered, resolve_within, HostResolver, Lookup, Resolving};
use std::io;
use std::net::IpAddr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

/// Answers every host with `answer` after `delay`, counting the lookups asked of it.
pub(crate) struct Scripted {
    pub(crate) answer: fn() -> io::Result<Vec<IpAddr>>,
    pub(crate) delay: Duration,
    pub(crate) asked: AtomicUsize,
}

impl Scripted {
    pub(crate) fn new(answer: fn() -> io::Result<Vec<IpAddr>>, delay: Duration) -> Self {
        Self {
            answer,
            delay,
            asked: AtomicUsize::new(0),
        }
    }
}

impl HostResolver for Scripted {
    fn resolve(&self, _host: &str) -> Resolving {
        self.asked.fetch_add(1, Ordering::SeqCst);
        let (answer, delay) = (self.answer, self.delay);
        Box::pin(async move {
            tokio::time::sleep(delay).await;
            answer()
        })
    }
}

pub(crate) fn both() -> io::Result<Vec<IpAddr>> {
    Ok(vec![
        "2001:db8::7".parse().unwrap(),
        "203.0.113.7".parse().unwrap(),
        "203.0.113.7".parse().unwrap(),
    ])
}

fn refused() -> io::Result<Vec<IpAddr>> {
    Err(io::Error::new(io::ErrorKind::NotFound, "no such host"))
}

fn empty() -> io::Result<Vec<IpAddr>> {
    Ok(vec![])
}

const SOON: Duration = Duration::from_millis(10);
const WITHIN: Duration = Duration::from_secs(3);

fn resolved(ips: &[&str]) -> Lookup {
    Lookup::Resolved(ips.iter().map(|s| s.to_string()).collect())
}

#[tokio::test(start_paused = true)]
async fn a_name_resolves_to_each_address_once_ipv4_first() {
    let resolver = Scripted::new(both, SOON);
    let got = resolve_within(&resolver, "turn1.example.net", WITHIN).await;
    assert_eq!(got, resolved(&["203.0.113.7", "2001:db8::7"]));
    assert_eq!(resolver.asked.load(Ordering::SeqCst), 1);
}

#[tokio::test(start_paused = true)]
async fn a_failed_or_empty_lookup_is_unresolved() {
    let host = "turn1.example.net";
    let failed = resolve_within(&Scripted::new(refused, SOON), host, WITHIN).await;
    let blank = resolve_within(&Scripted::new(empty, SOON), host, WITHIN).await;
    assert_eq!((failed, blank), (Lookup::Unresolved, Lookup::Unresolved));
}

/// A resolver that outlasts the deadline is abandoned. Control: the same resolver inside the
/// deadline answers, so it is the deadline, not the resolver, that made the first unresolved.
#[tokio::test(start_paused = true)]
async fn a_lookup_past_its_deadline_is_abandoned() {
    let slow = Scripted::new(both, Duration::from_secs(10));
    let host = "turn1.example.net";
    let started = tokio::time::Instant::now();
    assert_eq!(
        resolve_within(&slow, host, WITHIN).await,
        Lookup::Unresolved
    );
    assert_eq!(started.elapsed(), WITHIN, "it gave up at the deadline");
    let patient = Duration::from_secs(11);
    let got = resolve_within(&slow, host, patient).await;
    assert_eq!(got, resolved(&["203.0.113.7", "2001:db8::7"]));
}

#[tokio::test(start_paused = true)]
async fn an_address_literal_is_its_own_answer_with_no_lookup() {
    let resolver = Scripted::new(refused, SOON);
    for (host, ip) in [
        ("203.0.113.7", "203.0.113.7"),
        ("2001:db8::7", "2001:db8::7"),
        ("[2001:db8::7]", "2001:db8::7"),
    ] {
        assert_eq!(
            resolve_within(&resolver, host, WITHIN).await,
            resolved(&[ip])
        );
    }
    assert_eq!(resolver.asked.load(Ordering::SeqCst), 0);
    // Control: a name is not a literal, and is asked of the resolver.
    assert_eq!(literal("turn1.example.net"), None);
    let _ = resolve_within(&resolver, "turn1.example.net", WITHIN).await;
    assert_eq!(resolver.asked.load(Ordering::SeqCst), 1);
}

#[test]
fn addresses_are_ordered_ipv4_first_each_once() {
    let ips: Vec<IpAddr> = ["2001:db8::2", "198.51.100.9", "2001:db8::1", "198.51.100.1"]
        .iter()
        .chain(&["198.51.100.9"])
        .map(|s| s.parse().unwrap())
        .collect();
    assert_eq!(
        ordered(ips),
        ["198.51.100.1", "198.51.100.9", "2001:db8::1", "2001:db8::2"]
    );
}
