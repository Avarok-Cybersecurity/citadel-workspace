//! Datagram pairs: a peer connection's unreliable channel through our own relay, when no direct
//! path carries it (docs/plans/vpn/15-webtransport-datagrams.md §15.6).
//!
//! Each member takes a seat of a pair on one of our relays' WebTransport edges, and the edge
//! relays each datagram one seat sends to the other seat only, keyless. The two ends agree on the
//! pair in band (`citadel_negotiation::settings::DatagramPair`, merged to the lower CID's, so
//! there is one opener); the application asks its workspace server for each seat. Here: where a
//! pair ranks and what it may carry (`policy`), how long a seat lives and what each edge close
//! means (`lifetime`), the full-size proof (`probe`), and, natively, handing a proven seat to the
//! connection (`attach`). The seat's socket is `misc::udp_internal_interface::PairDatagrams`.

#[cfg(not(target_family = "wasm"))]
pub mod attach;
pub mod lifetime;
pub mod policy;
pub mod probe;
pub mod shell;
pub mod shell_io;
