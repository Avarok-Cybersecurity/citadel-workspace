//! Which UDP port WebTransport listens on. First the TCP port's own number (the contract's
//! default, docs/contracts/loopback-wt/CONTRACT.md); when the system refuses that one, a few
//! fixed others, so the agent still starts where Windows reserves the port (Hyper-V, WSL or
//! Docker hold ranges of it) or another program holds it.
//!
//! The fallbacks are derived from the TCP port, never chosen at random: a hosted page can only
//! dial a port its Content-Security-Policy names, so the ports an agent may use must be
//! predictable. Whichever port is bound is the one the link carries (`#wt=<port>.<hash>`,
//! certs::driver), so the menu bar and the tray hand pages the port actually in use.

use std::io::{self, ErrorKind};

/// How far apart the candidates are. Windows reserves ports in blocks (often 100 wide), so
/// neighbours of a refused port are likely refused too; 10000 apart lands in another block.
const STRIDE: u32 = 10_000;
/// How many fallbacks follow the TCP port's own number.
pub(crate) const FALLBACKS: usize = 3;
/// Candidates stay above the well-known ports, wrapping within 1024..=65535.
const LOWEST: u32 = 1024;
const SPAN: u32 = 65_536 - LOWEST;

/// The ports tried, in order: `tcp_port`, then [`FALLBACKS`] others [`STRIDE`] apart, wrapped
/// into 1024..=65535. 12345 gives 12345, 22345, 32345, 42345.
pub(crate) fn candidates(tcp_port: u16) -> [u16; FALLBACKS + 1] {
    let mut ports = [tcp_port; FALLBACKS + 1];
    let offset = u32::from(tcp_port).saturating_sub(LOWEST);
    for (k, port) in ports.iter_mut().enumerate().skip(1) {
        let wrapped = LOWEST + (offset + STRIDE * k as u32) % SPAN;
        *port = u16::try_from(wrapped).expect("wrapped below 65536");
    }
    ports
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
    fn the_released_port_falls_back_to_three_fixed_ports() {
        assert_eq!(candidates(12345), [12345, 22345, 32345, 42345]);
    }

    #[test]
    fn high_ports_wrap_above_the_well_known_ones() {
        for tcp in [1024, 49152, 60000, 65535] {
            let ports = candidates(tcp);
            assert_eq!(ports[0], tcp);
            for port in &ports[1..] {
                assert!(*port >= 1024, "{tcp}: {ports:?}");
            }
            let mut unique = ports.to_vec();
            unique.sort_unstable();
            unique.dedup();
            assert_eq!(unique.len(), ports.len(), "{tcp}: {ports:?}");
        }
        assert_eq!(
            candidates(60000),
            [60000, 5488, 15488, 25488],
            "wraps past 65535"
        );
    }

    #[test]
    fn only_a_refused_or_taken_port_tries_another() {
        assert!(tries_another(&ErrorKind::PermissionDenied.into()));
        assert!(tries_another(&ErrorKind::AddrInUse.into()));
        assert!(!tries_another(&ErrorKind::AddrNotAvailable.into()));
        assert!(!tries_another(&ErrorKind::InvalidInput.into()));
    }
}
