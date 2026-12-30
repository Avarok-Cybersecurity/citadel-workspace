//! The workspace server as a VPN exit serves a member only while it holds `UseVpn`
//! (docs/plans/vpn/07 §7.10): whether it does is read when the member's stream is built, a role
//! change that takes it away ends the live stream at once, telling the member why, and one that
//! gives it has the member served over the same connection.
//!
//! Control: drop the `exit::recheck` call from `command_processor::process_entry` → the demoted
//! member's stream stays open, the promoted guest is refused still, and both tests go red.
#![cfg(all(unix, feature = "vpn"))]

use citadel_sdk::vpn::citadel_vpn::{
    Ask, Audience, CloseReason, Frame, Packet, RecordsChoice, RefuseReason, Want,
};
use citadel_sdk::vpn::exit_config::{ExitRole, ExitSection};
use citadel_sdk::vpn::{
    exec, Budget, ConnectionFiles, ExitAdmitted, ExitEgress, ReadyExit, ThisMachine,
};
use citadel_sdk::vpn::{Serve, VpnPathRefusal};
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::workspace_vpn::exit;
use citadel_workspace_types::WorkspaceProtocolRequest;
use common::member_test_utils::GateKernel;
use common::roles_fixture::{GUEST_ROLE_ID, MEMBER_ROLE_ID, OWNER_ROLE_ID};
use common::workspace_turn_test_utils::{enrol, turn_kernel};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::{Sink, StreamExt};
use std::io;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

/// A member's VPN end, in memory: what the exit sends it comes out of the paired receiver.
struct MemSink(UnboundedSender<Packet>);

impl Budget for MemSink {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        Ok(1200)
    }
}

impl Sink<Packet> for MemSink {
    type Error = io::Error;
    fn poll_ready(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        self.0.unbounded_send(item).map_err(io::Error::other)
    }
    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn poll_close(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

/// An egress whose packets go nowhere: what is tested is whom it is opened to.
struct Nowhere;

impl Serve for Nowhere {
    type Requests = MemSink;
    type Responses = futures::stream::Pending<io::Result<Packet>>;
    fn split(self) -> (Self::Requests, Self::Responses) {
        (MemSink(unbounded().0), futures::stream::pending())
    }
}

impl ExitEgress for Nowhere {
    fn ready(&self, exit: &ExitRole) -> Result<ReadyExit, String> {
        let exit = exit.clone();
        Ok(Box::new(move |run| {
            let (setup, clients) = exit.setup(run);
            Box::pin(async move { Ok(exec(clients, Nowhere, setup.policy, setup.recording).await) })
        }))
    }
}

const SECTION: &str = r#"
label = "the office"
device = "citun0"
uplink = "eth0"
v4_pool = "10.77.0.0/16"
v6_prefix = "fd00:1::/64"
resolvers = ["9.9.9.9"]
block_private_destinations = true
block_outgoing_mail = true
blocked_ports = []
new_connections_per_second = 50
new_connections_per_second_total = 500
tracked_connections = 2000
tracked_connections_total = 8000
masquerade_ports = "50000-59999"
bandwidth_kbps_total = "unlimited"
bandwidth_kbps_per_peer = "unlimited"
records = "off"
records_days = 30
records_most_mb = 200
profile = "balanced"
offload = "off"
nft = "/usr/sbin/nft"
"#;

/// A workspace server with its exit on, and an admin.
async fn exit_on() -> std::sync::Arc<GateKernel> {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    let section: ExitSection = toml::from_str(SECTION).expect("a section");
    let role = section.check().expect("a role");
    let audience = Audience::Workspace;
    let exit = kernel
        .vpn_exit()
        .start(
            &role,
            audience,
            &Nowhere,
            Box::new(ThisMachine),
            Box::new(ConnectionFiles::in_folder(None)),
        )
        .expect("it starts");
    drop(tokio::spawn(exit));
    kernel
}

struct Member {
    says: UnboundedSender<io::Result<Packet>>,
    hears: UnboundedReceiver<Packet>,
    /// The member's connection, still there.
    _admitted: ExitAdmitted<String>,
}

async fn connect(kernel: &GateKernel, cid: u64, user_id: &str) -> Member {
    let (says, source) = unbounded::<io::Result<Packet>>();
    let (tx, hears) = unbounded();
    let _admitted = exit::admit(
        kernel,
        cid,
        user_id,
        Box::new(source),
        Box::new(MemSink(tx)),
    )
    .await;
    Member {
        says,
        hears,
        _admitted,
    }
}

impl Member {
    /// The next frame the member hears, if it hears one soon.
    async fn hears(&mut self) -> Option<Frame> {
        let packet = tokio::time::timeout(Duration::from_secs(5), self.hears.next())
            .await
            .ok()??;
        Frame::decode(packet.0.freeze()).ok()
    }

    async fn asks(&mut self) -> Option<Frame> {
        let ask = Frame::Ask(Ask {
            want: Want::Everything,
            records: RecordsChoice::ServerSetting,
            round: 0,
        })
        .encode();
        let ask = Packet(ask[..].into());
        self.says.unbounded_send(Ok(ask)).expect("the exit reads");
        self.hears().await
    }
}

async fn set_role(kernel: &GateKernel, user_id: &str, role: &str) {
    let request = WorkspaceProtocolRequest::UpdateMemberRole {
        user_id: user_id.into(),
        role: role.into(),
        metadata: None,
    };
    process_command_with_user(kernel, &request, "olive")
        .await
        .expect("answered");
}

const NOT_FOR_YOU: Option<Frame> = Some(Frame::Refuse(RefuseReason::NotForYou));

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_demoted_mid_stream_is_ended_as_not_for_you() {
    let kernel = exit_on().await;
    enrol(&kernel, "bob", MEMBER_ROLE_ID).await;
    let mut bob = connect(&kernel, 7, "bob").await;
    let granted = bob.asks().await;
    assert!(matches!(granted, Some(Frame::Grant(_))), "{granted:?}");

    set_role(&kernel, "bob", GUEST_ROLE_ID).await;

    let told = bob.hears().await;
    assert_eq!(told, Some(Frame::Close(CloseReason::NotForYou)));
    assert_eq!(bob.asks().await, NOT_FOR_YOU);
}

/// A guest made a member mid-session is served over the same connection; the member beside it,
/// whom the change leaves as it was, is told nothing.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_guest_promoted_mid_session_is_served_and_a_kept_member_hears_nothing() {
    let kernel = exit_on().await;
    enrol(&kernel, "bob", MEMBER_ROLE_ID).await;
    enrol(&kernel, "gus", GUEST_ROLE_ID).await;
    let mut gus = connect(&kernel, 8, "gus").await;
    let mut bob = connect(&kernel, 7, "bob").await;
    assert_eq!(gus.asks().await, NOT_FOR_YOU);

    set_role(&kernel, "gus", MEMBER_ROLE_ID).await;

    let served = tokio::time::timeout(Duration::from_secs(5), async {
        while !matches!(gus.asks().await, Some(Frame::Grant(_))) {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    });
    served.await.expect("the guest is a member and is refused");
    assert!(bob.hears.try_recv().is_err(), "bob is told nothing");
}
