//! A tunnel is turned on only through an offered, agreed server, and the view says what runs.

use super::*;

#[tokio::test]
async fn a_server_is_turned_on_only_when_offered_and_a_workspaces_when_agreed_to() {
    let store = MemoryKv::default();
    let through = |server| VpnSettings { server, ..on() };
    let nothing_offered = Context {
        workspace_servers: &[],
        ..cx(&store, VpnSupport::Ready)
    };
    let automatic = through(VpnServerChoice::Automatic);
    assert_eq!(
        refusal(nothing_offered, set(automatic)).await,
        VpnFailureReason::NotOffered
    );
    let unoffered = through(VpnServerChoice::WorkspaceServer { cid: 6 });
    assert_eq!(
        refusal(cx(&store, VpnSupport::Ready), set(unoffered)).await,
        VpnFailureReason::NotOffered
    );
    let offered = through(VpnServerChoice::WorkspaceServer { cid: 5 });
    assert_eq!(
        refusal(cx(&store, VpnSupport::Ready), set(offered.clone())).await,
        VpnFailureReason::NoConsent
    );
    view(
        cx(&store, VpnSupport::Ready),
        act(VpnAction::AgreeWorkspace),
    )
    .await;
    let saved = view(cx(&store, VpnSupport::Ready), set(offered.clone())).await;
    assert_eq!(saved.settings, offered);
}

#[tokio::test]
async fn a_running_tunnel_is_what_the_view_says() {
    use crate::kernel::vpn::tunnel::ask::TunnelStatus;
    use citadel_internal_service_types::vpn::{VpnCarrier, VpnLive};
    let store = MemoryKv::default();
    let live = VpnLive {
        carrier: Some(VpnCarrier::Contact { cid: Some(7) }),
        since_utc_ms: Some(1),
        rtt_ms: Some(23),
        sent_bps: Some(8),
        received_bps: Some(16),
        again_within_ms: 6_000,
    };
    let running = Context {
        tunnel: Some(TunnelStatus {
            state: VpnState::Connected,
            server: Some(9),
            resolvers: vec!["10.77.0.1".parse().unwrap()],
            live: Some(live.clone()),
            block_ends_utc_ms: Some(7),
            blocking: Some(true),
        }),
        ..cx(&store, VpnSupport::Ready)
    };
    let status = view(running, get()).await.status;
    assert_eq!(
        (status.state, status.server),
        (VpnState::Connected, Some(9))
    );
    assert_eq!(status.live, Some(live));
    assert_eq!(
        (status.block_ends_utc_ms, status.blocking),
        (Some(7), Some(true))
    );
    assert_eq!(
        status.resolvers,
        vec!["10.77.0.1".parse::<std::net::IpAddr>().unwrap()]
    );
}

/// Control: leave the check out, and a second account's tunnel takes the helper from the first.
#[tokio::test]
async fn it_is_not_turned_on_while_another_account_here_has_it() {
    let store = MemoryKv::default();
    let elsewhere = Context {
        elsewhere: Some(8),
        ..cx(&store, VpnSupport::Ready)
    };
    let on = VpnSettings {
        server: VpnServerChoice::Person { cid: 3 },
        ..on()
    };
    assert_eq!(
        refusal(elsewhere, set(on)).await,
        VpnFailureReason::OnElsewhere { cid: 8 }
    );
}
