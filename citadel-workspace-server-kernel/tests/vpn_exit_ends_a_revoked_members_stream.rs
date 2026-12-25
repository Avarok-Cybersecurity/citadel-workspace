//! The workspace server as a VPN exit serves a member only while it holds `UseVpn`
//! (docs/plans/vpn/07 §7.10): whether it does is read when the member's stream is built, a role
//! change that takes it away ends the live stream at once, telling the member why, and one that
//! gives it joins the member again from the same connection.
//!
//! Controls: drop the `exit::recheck` call from `command_processor::process_entry` → the demoted
//! member's stream stays open and the first test goes red; drop the re-admission loop from
//! `exit::recheck` → the promoted guest is never joined and the last test goes red.
#![cfg(feature = "vpn")]

use citadel_sdk::vpn::citadel_vpn::{
    Audience, CloseReason, Frame, IpNet, Packet, Records, ServerOffer, Serves,
};
use citadel_sdk::vpn::Budget;
use citadel_sdk::vpn::VpnPathRefusal;
use citadel_types::proto::volunteer::{Bound, ResourceLimit};
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::workspace_vpn::exit::{self, ExitSource};
use citadel_workspace_types::WorkspaceProtocolRequest;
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

struct Member {
    /// Kept so the member's source stays open until the exit ends it.
    sends: UnboundedSender<io::Result<Packet>>,
    hears: UnboundedReceiver<Packet>,
    stream: exit::ExitClient,
    /// The member's connection, still there.
    _admitted: exit::ExitAdmitted,
}

async fn connect(
    kernel: &common::member_test_utils::GateKernel,
    cid: u64,
    user_id: &str,
) -> Member {
    let (sends, source) = unbounded::<io::Result<Packet>>();
    let (tx, hears) = unbounded();
    let source: ExitSource = Box::new(source);
    let (stream, admitted) = exit::admit(kernel, cid, user_id, source, Box::new(MemSink(tx))).await;
    Member {
        sends,
        hears,
        stream,
        _admitted: admitted,
    }
}

async fn set_role(kernel: &common::member_test_utils::GateKernel, user_id: &str, role: &str) {
    let request = WorkspaceProtocolRequest::UpdateMemberRole {
        user_id: user_id.into(),
        role: role.into(),
        metadata: None,
    };
    process_command_with_user(kernel, &request, "olive")
        .await
        .expect("answered");
}

/// The next frame the member hears, if it hears one soon.
async fn heard(member: &mut Member) -> Option<Frame> {
    let packet = tokio::time::timeout(Duration::from_secs(5), member.hears.next())
        .await
        .ok()??;
    Frame::decode(packet.0.freeze()).ok()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_demoted_mid_stream_is_ended_as_not_for_you() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "bob", MEMBER_ROLE_ID).await;
    let mut bob = connect(&kernel, 7, "bob").await;
    assert!(bob.stream.in_audience, "a member holds UseVpn");

    set_role(&kernel, "bob", GUEST_ROLE_ID).await;

    assert_eq!(
        heard(&mut bob).await,
        Some(Frame::Close(CloseReason::NotForYou))
    );
    let ended = tokio::time::timeout(Duration::from_secs(5), bob.stream.source.next()).await;
    assert!(matches!(ended, Ok(None)), "the stream ends: {ended:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_guest_is_admitted_outside_the_audience_and_a_kept_member_stays() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "bob", MEMBER_ROLE_ID).await;
    enrol(&kernel, "gus", GUEST_ROLE_ID).await;
    let gus = connect(&kernel, 8, "gus").await;
    assert!(!gus.stream.in_audience, "the exit refuses a guest's asks");
    let mut bob = connect(&kernel, 7, "bob").await;

    // A change that leaves bob his UseVpn ends nothing.
    set_role(&kernel, "gus", MEMBER_ROLE_ID).await;
    let quiet = tokio::time::timeout(Duration::from_secs(2), bob.stream.source.next()).await;
    assert!(quiet.is_err(), "bob's stream stays open: {quiet:?}");
    assert!(bob.hears.try_recv().is_err(), "bob is told nothing");
}

/// A guest made a member mid-session is joined again from the same connection, in the audience:
/// what it sends next reaches the running exit through the new join.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_guest_promoted_mid_session_is_joined_again_in_the_audience() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "gus", GUEST_ROLE_ID).await;
    let mut joins = kernel.vpn_exit().serve(offer());
    let mut gus = connect(&kernel, 8, "gus").await;
    assert!(!gus.stream.in_audience);

    set_role(&kernel, "gus", MEMBER_ROLE_ID).await;

    let joined = tokio::time::timeout(Duration::from_secs(5), joins.next()).await;
    let mut joined = joined.expect("joined again").expect("a client");
    assert_eq!((joined.cid, joined.in_audience), (8, true));
    let ended = tokio::time::timeout(Duration::from_secs(5), gus.stream.source.next()).await;
    assert!(
        matches!(ended, Ok(None)),
        "the refused join ends: {ended:?}"
    );
    let packet = Packet(Default::default());
    gus.sends.unbounded_send(Ok(packet)).unwrap();
    let read = tokio::time::timeout(Duration::from_secs(5), joined.source.next()).await;
    assert!(
        matches!(read, Ok(Some(Ok(_)))),
        "read on the new join: {read:?}"
    );
}

fn offer() -> ServerOffer {
    ServerOffer {
        label: "the office".into(),
        region: None,
        serves: Serves::Internet,
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()),
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        mtu: 1280,
        records: Records::Counts,
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Workspace,
    }
}
