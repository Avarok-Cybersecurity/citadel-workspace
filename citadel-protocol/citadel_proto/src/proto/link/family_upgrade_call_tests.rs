//! The client-server upgrade while a call holds a route (plan 18.4): neither the upgrade nor the
//! way back runs mid-call, and a heal mid-call may land on IPv6 and stays there.

use super::tests::{local, started, ticks, v4, v6, Net};
use citadel_io::tokio;

/// Control: pass `false` for `call_holds` in `tick` and the session moves mid-call.
#[tokio::test(start_paused = true)]
async fn ipv6_appearing_mid_call_moves_nothing_until_the_call_ends() {
    local(async {
        let net = Net::new();
        net.with(|s| s.call_holds = true);
        let task = started(&net).await;
        ticks(4).await;
        assert!(net.moves().is_empty(), "moved onto IPv6 mid-call");
        net.with(|s| s.call_holds = false);
        ticks(2).await;
        assert_eq!((net.moves(), net.current()), (vec![v6()], v6()));
        task.abort();
    })
    .await;
}

/// Control: as above; the way back runs mid-call.
#[tokio::test(start_paused = true)]
async fn a_worse_ipv6_path_goes_back_only_once_the_call_ends() {
    local(async {
        let net = Net::new();
        let task = started(&net).await;
        ticks(2).await;
        assert_eq!(net.current(), v6());
        net.with(|s| {
            s.call_holds = true;
            s.v6_rtt_ms = 200;
        });
        ticks(5).await;
        assert_eq!(net.moves(), vec![v6()], "went back mid-call");
        net.with(|s| s.call_holds = false);
        ticks(3).await;
        assert_eq!((net.moves(), net.current()), (vec![v6(), v4()], v4()));
        task.abort();
    })
    .await;
}

/// A heal mid-call lands where its dial lands, IPv6 here, and the session stays there after the
/// call: it is at home, not an upgrade to be judged against the IPv4 it came from. Control: drop
/// `link.healed()` from `run_upgrade` and the session goes back to IPv4 once the call ends.
#[tokio::test(start_paused = true)]
async fn a_heal_mid_call_may_land_on_ipv6_and_stays_there() {
    local(async {
        let net = Net::new();
        let task = started(&net).await;
        ticks(2).await;
        assert_eq!(net.current(), v6());
        net.with(|s| {
            s.call_holds = true;
            s.v6_rtt_ms = 200;
            s.current = v6();
            s.heals += 1;
        });
        ticks(3).await;
        net.with(|s| s.call_holds = false);
        ticks(5).await;
        assert_eq!((net.moves(), net.current()), (vec![v6()], v6()));
        task.abort();
    })
    .await;
}
