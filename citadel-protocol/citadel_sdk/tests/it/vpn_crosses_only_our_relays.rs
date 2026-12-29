//! A TURN route carries VPN traffic only when the workspace's policy lets TURN carry it and every
//! relay on the route is known to be ours (docs/plans/vpn/08-relay-and-paths.md §8.3), as the end
//! that allocated it said in the stage's signalling.
//!
//! ```text
//! policy: TURN carries Vpn (the admin's switch on)
//!   our relay (priority 0), managed links      → VPN carried
//!   Cloudflare's (priority at the line)        → VPN refused: the relay may not carry it
//!   our relay, said to nobody                  → the end that allocated it carries VPN (it knows
//!     its own relay); the other refuses: the relay may not carry it. The legacy campaign never
//!     learns the peer's version, so it says nothing, as an older peer does.
//! policy: TURN without Vpn (the switch off), our relay → VPN refused: the rule is closed
//! ```
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing,vpn --test it
//! -E 'test(/vpn_crosses_only_our_relays/)' --run-ignored all`.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", feature = "vpn"))]
mod tests {
    use crate::coturn::{Coturn, PASSWORD, USER};
    use crate::relay_pair::pair::*;
    use citadel_io::tokio;
    use citadel_sdk::prefabs::server::empty::EmptyKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_test_node, wait_for_peers};
    use citadel_sdk::vpn::{get_vpn_packets, healing, VpnPacketSink, VpnPacketSource, Wants};
    use citadel_types::proto::vpn::VpnPathRefusal;
    use rstest::rstest;
    use std::sync::Arc;
    use std::time::Duration;

    /// Direct disabled, so the pair takes TURN. Whether TURN carries VPN is the admin's switch
    /// (`ServerVpnPolicy`), which places the `Vpn` class on the policy clients are sent.
    fn policy() -> PathPolicy {
        let rules = PathKind::ALL
            .into_iter()
            .map(|kind| PathRule {
                kind,
                enabled: kind != PathKind::Direct,
                attempt_timeout: Duration::from_secs(30),
                cost_weight: 1,
                classes: PathClasses::of(&PathClass::EVERY),
            })
            .collect();
        PathPolicy::new(rules, PathClasses::NONE).unwrap()
    }

    fn legacy() -> LinkManagerMode {
        LinkManagerMode::Legacy
    }

    fn production() -> LinkManagerMode {
        LinkManagerMode::production().unwrap()
    }

    /// Test bound: how long the pair's datagram channel is awaited.
    const UDP_WAIT: Duration = Duration::from_secs(10);
    const OURS: u8 = 0;
    const CLOUDFLARE: u8 = RankedPath::THIRD_PARTY_RELAY_PRIORITY;
    const CARRIED: Option<VpnPathRefusal> = None;
    const NOT_OURS: Option<VpnPathRefusal> = Some(VpnPathRefusal::RelayNotOurs {
        path: PathKind::Turn,
    });
    const CLOSED: Option<VpnPathRefusal> = Some(VpnPathRefusal::RelayNotAllowed {
        path: PathKind::Turn,
    });

    /// Each end's answer, the carrying end first.
    #[rstest]
    #[case::our_relay_with_the_switch_on(true, OURS, production, [CARRIED, CARRIED])]
    #[case::cloudflare_with_the_switch_on(true, CLOUDFLARE, production, [NOT_OURS, NOT_OURS])]
    #[case::a_relay_said_to_nobody(true, OURS, legacy, [CARRIED, NOT_OURS])]
    #[case::our_relay_with_the_switch_off(false, OURS, production, [CLOSED, CLOSED])]
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn vpn_crosses_only_our_relays(
        #[case] switch_on: bool,
        #[case] priority: u8,
        #[case] mode: fn() -> LinkManagerMode,
        #[case] expect: [Option<VpnPathRefusal>; 2],
    ) {
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let saw = seen.clone();
        let coturn = Coturn::start(Duration::from_secs(600));
        let server = TurnServerCredential::new(&coturn.url("udp"), USER, PASSWORD, None)
            .unwrap()
            .with_priority(priority);
        let relay = TurnRelayConfig::new(vec![server], TurnPolicy::RelayOnly);
        let workspace = server_test_node(EmptyKernel::<StackedRatchet>::default(), move |b| {
            let _ = b.with_path_policy(policy());
            b.vpn_policy().allow_through_relays(switch_on);
        });
        run_pair_built(
            workspace,
            Some(relay),
            UdpMode::Enabled,
            Arc::new(move |me, mut conn: PeerConnectSuccess<StackedRatchet>| {
                let saw = saw.clone();
                Box::pin(async move {
                    let cell = conn.channel.p2p_path_cell();
                    assert_eq!(
                        cell.ensure_direct().await.unwrap(),
                        P2pPath::Turn,
                        "peer {me}"
                    );
                    let refusal = cell.vpn_refusal();
                    saw.lock().unwrap().push(refusal);
                    // A tunnel reads the same through the want it holds, on the pair's ends and
                    // on ends that follow its heals.
                    let udp_rx = conn.udp_channel_rx.take().expect("UDP mode is enabled");
                    let mut udp = tokio::time::timeout(UDP_WAIT, udp_rx)
                        .await
                        .expect("no datagram channel")
                        .expect("dropped");
                    let (source, sink) = get_vpn_packets(&mut udp).expect("VPN ends");
                    assert_eq!(sink.want().refusal(), refusal, "peer {me}: the pair's want");
                    let later = futures::stream::pending::<(VpnPacketSource, VpnPacketSink, ())>();
                    let (_source, healing_sink) = healing(source, sink, later);
                    let want = healing_sink.want();
                    assert_eq!(want.refusal(), refusal, "peer {me}: the healing want");
                    wait_for_peers().await;
                })
            }),
            Arc::new(|_, _| {}),
            move |_, builder: &mut DefaultNodeBuilder| {
                let _ = builder.with_link_manager(mode());
            },
        )
        .await;
        let mut seen = seen.lock().unwrap().clone();
        seen.sort_by_key(Option::is_some);
        assert_eq!(seen, expect);
    }
}
