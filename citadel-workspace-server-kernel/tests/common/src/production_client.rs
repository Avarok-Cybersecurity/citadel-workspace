//! Talking to the production server over a real SDK channel.

use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::ServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};
use futures::StreamExt;
use std::net::SocketAddr;
use std::time::Duration;

const PASSWORD: &str = "password123";
const MUST_ANSWER_WITHIN: Duration = Duration::from_secs(90);

/// Sends `request` until a response `accept` takes, retrying on `Error`:
/// enrolment runs on its own task after ConnectSuccess, so the first ask can
/// land before the record exists.
pub async fn ask<R: Ratchet, T>(
    tx: &mut PeerChannelSendHalf<R>,
    rx: &mut PeerChannelRecvHalf<R>,
    request: WorkspaceProtocolRequest,
    accept: impl Fn(WorkspaceProtocolResponse) -> Option<T>,
) -> Result<T, NetworkError> {
    for _ in 0..50 {
        let payload = WorkspaceProtocolPayload::Request(request.clone());
        tx.send(serde_json::to_vec(&payload).expect("encode"))
            .await?;
        while let Some(bytes) = rx.next().await {
            let Ok(WorkspaceProtocolPayload::Response(response)) =
                serde_json::from_slice::<WorkspaceProtocolPayload>(bytes.as_ref())
            else {
                continue;
            };
            if matches!(*response, WorkspaceProtocolResponse::Error(_)) {
                break;
            }
            if let Some(found) = accept(*response) {
                return Ok(found);
            }
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    Err(NetworkError::msg("the server never gave the wanted answer"))
}

/// `username` registering at `addr`, and connected with it.
pub fn registration(addr: SocketAddr, username: &str) -> ServerConnectionSettings<StackedRatchet> {
    ServerConnectionSettingsBuilder::credentialed_registration(
        addr,
        username,
        username,
        PASSWORD,
        crate::sign_in_client::TEST_SERVER_CERTIFICATE,
    )
    .with_udp_mode(UdpMode::Disabled)
    .build()
    .expect("settings")
}

/// Runs a client node with `settings` until `on_connect` finishes, and returns
/// what it produced.
pub async fn run_client<T, F, Fut>(
    settings: ServerConnectionSettings<StackedRatchet>,
    on_connect: F,
) -> T
where
    T: Send + 'static,
    F: FnOnce(CitadelClientServerConnection<StackedRatchet>) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = Result<T, NetworkError>> + Send + 'static,
{
    let (done_tx, done_rx) = tokio::sync::oneshot::channel::<T>();
    let slot = std::sync::Mutex::new(Some((done_tx, on_connect)));
    let kernel = SingleClientServerConnectionKernel::new(settings, move |conn| {
        let taken = slot.lock().unwrap().take();
        async move {
            let (done_tx, on_connect) = taken.expect("connected once");
            let _ = done_tx.send(on_connect(conn).await?);
            Ok(())
        }
    });
    let mut builder = DefaultNodeBuilder::default();
    let client = builder
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_backend(BackendType::InMemory)
        .with_insecure_skip_cert_verification()
        .as_test_node()
        .build(kernel)
        .expect("client node");
    let client = tokio::spawn(client);
    tokio::select! {
        Ok(found) = done_rx => found,
        done = client => panic!("the client ended first: {:?}", done.map(|r| r.err())),
        _ = tokio::time::sleep(MUST_ANSWER_WITHIN) => panic!("no answer within {MUST_ANSWER_WITHIN:?}"),
    }
}
