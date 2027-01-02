//! A volunteer that stops ends the routes through it at once: each end hears its end closed and
//! the QUIC connection over it fails, so a warm standby can take its place without waiting for
//! the route's silence to be noticed.

use std::time::Duration;

use citadel_io::tokio;
use citadel_io::tokio::io::AsyncReadExt;
use citadel_types::proto::volunteer::{
    NodeSettings, PeerRelayUse, RelayScope, TunnelEnd, VolunteerRelayConfig,
};

use super::{hub, routes};
use crate::proto::peer::volunteer::driver::{DriverInput, VolunteerReport};
use crate::proto::peer::volunteer::pair_fixtures::*;

/// Far below the route's idle timeout: only an explicit close ends a read this soon.
const PROMPTLY: Duration = Duration::from_secs(3);

async fn ended(s: &mut Session) -> TunnelEnd {
    loop {
        if let VolunteerReport::Ended(end) = next(s).await {
            return end;
        }
    }
}

#[tokio::test]
async fn a_volunteer_that_stops_ends_both_routes_through_it_at_once() {
    local(async {
        let mut w = tunnel_up(Settings::First).await;
        let (mut at_a, mut at_c) = routes(&w).await;
        let stopped = NodeSettings {
            volunteer: VolunteerRelayConfig::DISABLED,
            use_policy: PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
            relay_only: false,
        };
        hub(&w.b, B).input(DriverInput::Settings(stopped));
        let (a_end, c_end) = tokio::join!(ended(&mut w.a), ended(&mut w.c));
        assert_eq!(
            (a_end, c_end),
            (
                TunnelEnd {
                    peer: B,
                    tid: w.ready.tid
                },
                TunnelEnd {
                    peer: B,
                    tid: w.accepted.tid
                }
            )
        );
        let (mut buf_a, mut buf_c) = ([0u8; 16], [0u8; 16]);
        let (a, c) = tokio::join!(
            tokio::time::timeout(PROMPTLY, at_a.read(&mut buf_a)),
            tokio::time::timeout(PROMPTLY, at_c.read(&mut buf_c))
        );
        assert!(
            matches!(a, Ok(Err(_)) | Ok(Ok(0))),
            "A's route still open: {a:?}"
        );
        assert!(
            matches!(c, Ok(Err(_)) | Ok(Ok(0))),
            "C's route still open: {c:?}"
        );
    })
    .await
}

#[cfg(unix)]
#[path = "hub_own_vpn_tests.rs"]
mod own_vpn;
