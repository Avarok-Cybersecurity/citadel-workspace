//! Merge-queue run 51283949099: under parallel load on a Windows runner, both allocators sat in
//! ranges the other protocol had reserved, so every draw from either was refused (WSAEACCES).
//! Each allocator hands out ports in sequence and skips only its own protocol's reservations.
use super::never_picked;
use crate::proto::misc::native_twin_ports::{draw_pair, SERVER_RANDOM_DRAWS};
use std::cell::Cell;
use std::io;
use std::net::SocketAddr;
use std::ops::Range;

/// One run, reserved for UDP where TCP's allocator walks and for TCP where UDP's walks.
const RESERVED: Range<u16> = 50_000..50_100;
/// Where the random draws land when they escape the run.
const OUTSIDE: u16 = 60_000;

type Bound = io::Result<(u16, SocketAddr)>;

fn any() -> SocketAddr {
    "127.0.0.1:0".parse().unwrap()
}

/// A protocol whose allocator walks up through `RESERVED`, which the other protocol reserved.
fn walking_through_the_run() -> impl Fn(SocketAddr) -> Bound {
    let next = Cell::new(RESERVED.start);
    move |at: SocketAddr| match at.port() {
        0 => {
            let port = next.replace(next.get() + 1);
            Ok((port, SocketAddr::new(at.ip(), port)))
        }
        port if RESERVED.contains(&port) => Err(io::Error::from(io::ErrorKind::PermissionDenied)),
        port => Ok((port, at)),
    }
}

#[test]
fn a_server_asked_for_any_port_escapes_runs_both_allocators_sit_in() {
    let picks = Cell::new(0);
    let pick = || {
        picks.set(picks.get() + 1);
        OUTSIDE
    };
    let (tcp, udp) = draw_pair(
        any(),
        walking_through_the_run(),
        walking_through_the_run(),
        pick,
    )
    .expect("no pair although a port outside the run was free in both");
    assert_eq!((tcp, udp), (OUTSIDE, OUTSIDE));
    assert_eq!(
        picks.get(),
        1,
        "the allocators' draws should have been spent first"
    );
}

#[test]
fn the_random_draws_are_bounded_and_the_refusal_names_the_reserved_ranges() {
    let picks = Cell::new(0);
    let inside = || {
        picks.set(picks.get() + 1);
        RESERVED.start + 50
    };
    let err = draw_pair(
        any(),
        walking_through_the_run(),
        walking_through_the_run(),
        inside,
    )
    .expect_err("bound a pair inside the reserved run");
    assert_eq!(picks.get(), SERVER_RANDOM_DRAWS);
    assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
    assert!(err.to_string().contains("excludedportrange"), "{err}");
}

#[test]
fn a_server_asked_for_an_explicit_port_draws_no_other() {
    let reserved = SocketAddr::new(any().ip(), RESERVED.start);
    let err = draw_pair(
        reserved,
        walking_through_the_run(),
        walking_through_the_run(),
        never_picked,
    )
    .expect_err("bound a reserved port");
    assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
}
