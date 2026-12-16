//! Which UDP port WebTransport listens on. First the TCP port's own number (the contract's
//! default, docs/contracts/loopback-wt/CONTRACT.md); when the system refuses that one, the fixed
//! fallbacks in `wt-fallback-ports.json`, so the agent still starts where Windows reserves the
//! port (Hyper-V, WSL, Docker or winnat hold ranges of it) or another program holds it.
//!
//! The fallbacks are one fixed list, never chosen at random nor derived from the TCP port: a
//! hosted page can only dial a port its Content-Security-Policy names, so the ports an agent may
//! use must be known to the CSP and the page in advance. `wt-fallback-ports.json` is that list's
//! one source: this module, the hosted CSPs (deploy/tenant-worker/control/ui.mjs,
//! docker/ui/nginx.conf.template, held to it by scripts/check-wt-fallback-origins.mjs) and the
//! page (citadel-workspaces/src/lib/loopback-wt/wt-ports.ts) all read it. Whichever port is bound
//! is the one the link carries (`#wt=<port>.<hash>`, certs::driver).
//!
//! How the six were chosen. Windows' excluded port ranges (`netsh int ipv4 show
//! excludedportrange protocol=udp`) are reserved by Hyper-V, WSL, Docker and winnat in blocks,
//! usually 100 wide and inside the dynamic range 49152-65535; on machines whose dynamic range was
//! moved down (to 1024 on some), anywhere above 1024. So every fallback is:
//! - below 49152, outside the default dynamic range of Windows (and of macOS);
//! - at least 5000 from every other candidate and from 12345, so one reserved block, or a run of
//!   them, cannot cover two;
//! - unassigned in IANA's registry (checked 2026-12-16; 12345 itself is italk's), so no common
//!   service is expected on it. 27345 (ImagePump) and 7345 (the Swiss Exchange's 7300-7359) were
//!   passed over for that reason.
//!
//! 22345, 32345 and 42345 were the first three and keep their place, so an agent that fell back
//! before keeps its port. 37345, 42345 and 47345 lie in Linux's default ephemeral range
//! (32768-60999), where an outgoing socket can briefly hold one; that only moves the agent to the
//! next candidate.

use std::io::{self, ErrorKind};

/// The fallbacks, in the order tried (wt-fallback-ports.json, a JSON array that is also a Rust
/// array expression, so it is checked as `[u16; 6]` at compile time).
pub(crate) const FALLBACK_PORTS: [u16; 6] = include!("../wt-fallback-ports.json");

/// The ports tried, in order: `tcp_port`, then each of [`FALLBACK_PORTS`] that is not it.
pub(crate) fn candidates(tcp_port: u16) -> Vec<u16> {
    std::iter::once(tcp_port)
        .chain(FALLBACK_PORTS.into_iter().filter(|p| *p != tcp_port))
        .collect()
}

/// Whether a refusal of one candidate moves on to the next: the system denied the port
/// (WSAEACCES, a reserved range) or something already holds it. Any other failure is not about
/// the port, and another port would not help.
pub(crate) fn tries_another(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        ErrorKind::PermissionDenied | ErrorKind::AddrInUse
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_released_port_falls_back_to_six_fixed_ports() {
        assert_eq!(
            candidates(12345),
            [12345, 22345, 32345, 42345, 17345, 37345, 47345]
        );
    }

    #[test]
    fn the_fallbacks_lie_below_the_dynamic_range_and_far_apart() {
        let mut all: Vec<u16> = candidates(12345);
        all.sort_unstable();
        for pair in all.windows(2) {
            assert!(pair[1] - pair[0] >= 5000, "{all:?}");
        }
        for port in FALLBACK_PORTS {
            assert!((1024..49152).contains(&port), "{port}");
        }
    }

    #[test]
    fn a_tcp_port_that_is_a_fallback_is_tried_once() {
        assert_eq!(
            candidates(32345),
            [32345, 22345, 42345, 17345, 37345, 47345]
        );
        assert_eq!(candidates(5000).len(), FALLBACK_PORTS.len() + 1);
    }

    #[test]
    fn only_a_refused_or_taken_port_tries_another() {
        assert!(tries_another(&ErrorKind::PermissionDenied.into()));
        assert!(tries_another(&ErrorKind::AddrInUse.into()));
        assert!(!tries_another(&ErrorKind::AddrNotAvailable.into()));
        assert!(!tries_another(&ErrorKind::InvalidInput.into()));
    }
}
