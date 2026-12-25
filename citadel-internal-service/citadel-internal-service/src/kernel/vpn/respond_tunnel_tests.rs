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
    let store = MemoryKv::default();
    let running = Context {
        tunnel: Some(TunnelStatus {
            state: VpnState::Connected,
            server: Some(9),
            resolvers: vec!["10.77.0.1".parse().unwrap()],
        }),
        ..cx(&store, VpnSupport::Ready)
    };
    let status = view(running, get()).await.status;
    assert_eq!(
        (status.state, status.server),
        (VpnState::Connected, Some(9))
    );
    assert_eq!(
        status.resolvers,
        vec!["10.77.0.1".parse::<std::net::IpAddr>().unwrap()]
    );
}
