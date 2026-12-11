//! The C2S demux: which frames reach a session's server path, which reach its windows, and a
//! `ServerPath` built on it answered by the real server service.

use super::c2s_demux::{session_server_path, ServerFrameRoutes, SessionLinkStatus};
use super::server_path_tests::{dev, local, sealed, service, TestService};
use crate::kernel::server_link::SessionLink;
use citadel_multipath::memory::{key_of, MemClock};
use citadel_multipath::path::{Directory, ForwardOutcome, Forwarder};
use citadel_multipath::server::{Answer, ServerFrame, SERVER_FRAME_TAG};
use citadel_multipath::{Cid, FrameLink, LinkHealth};
use futures::future::BoxFuture;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::sync::mpsc;

const CID: u64 = 7;

/// Long enough for an in-process answer; a frame the demux lost fails here instead of hanging.
async fn within<F: std::future::Future>(f: F) -> F::Output {
    tokio::time::timeout(std::time::Duration::from_secs(5), f)
        .await
        .expect("no answer: the demux lost the frame")
}

fn server_frame(id: u64) -> Vec<u8> {
    ServerFrame::Reply {
        id,
        answer: Ok(Answer::Published),
    }
    .encode()
}

#[test]
fn the_workspace_protocol_goes_on_to_the_windows() {
    let routes = ServerFrameRoutes::new(4);
    let mut rx = routes.attach(CID);
    assert!(routes.on_server_frame(CID, b"{\"Request\":{}}"));
    assert!(rx.try_recv().is_err(), "the path never sees it");
}

#[test]
fn a_server_frame_goes_to_the_attached_path_only() {
    let routes = ServerFrameRoutes::new(4);
    let mut rx = routes.attach(CID);
    let frame = server_frame(1);
    assert_eq!(frame[0], SERVER_FRAME_TAG);
    assert!(
        !routes.on_server_frame(CID, &frame),
        "kept from the windows"
    );
    assert_eq!(rx.try_recv().expect("delivered"), frame);
}

#[test]
fn a_server_frame_with_no_path_is_dropped_not_shown_to_windows() {
    let routes = ServerFrameRoutes::new(4);
    assert!(!routes.on_server_frame(CID, &server_frame(1)));
    let _other = routes.attach(CID + 1);
    assert!(!routes.on_server_frame(CID, &server_frame(2)));
}

#[test]
fn a_newer_attach_replaces_the_older_and_detach_ends_it() {
    let routes = ServerFrameRoutes::new(4);
    let mut old = routes.attach(CID);
    let mut new = routes.attach(CID);
    routes.on_server_frame(CID, &server_frame(1));
    assert!(matches!(
        old.try_recv(),
        Err(mpsc::error::TryRecvError::Disconnected)
    ));
    assert!(new.try_recv().is_ok());
    routes.detach(CID);
    routes.on_server_frame(CID, &server_frame(2));
    assert!(matches!(
        new.try_recv(),
        Err(mpsc::error::TryRecvError::Disconnected)
    ));
}

#[test]
fn a_path_that_is_behind_loses_the_newest_frame_not_the_oldest() {
    let routes = ServerFrameRoutes::new(1);
    let mut rx = routes.attach(CID);
    assert!(!routes.on_server_frame(CID, &server_frame(1)));
    assert!(!routes.on_server_frame(CID, &server_frame(2)));
    assert_eq!(rx.try_recv().expect("first kept"), server_frame(1));
    assert!(rx.try_recv().is_err());
}

/// The session's C2S link: what the path sends lands in `sent`.
struct FakeLink {
    sent: mpsc::UnboundedSender<Vec<u8>>,
    up: AtomicBool,
}

impl SessionLink for FakeLink {
    fn send_to_server(&self, cid: u64, frame: Vec<u8>) -> BoxFuture<'static, Result<(), String>> {
        assert_eq!(cid, CID);
        let sent = self.sent.send(frame).map_err(|e| e.to_string());
        Box::pin(async move { sent })
    }
}

impl SessionLinkStatus for FakeLink {
    fn is_up(&self, cid: u64) -> bool {
        cid == CID && self.up.load(Ordering::SeqCst)
    }
}

/// The server's side of session `CID`: requests answered by `server`, and what it forwards to
/// the device, both offered to `routes` as the C2S reader would.
fn serve(server: &Rc<TestService>, routes: &Arc<ServerFrameRoutes>) -> Arc<FakeLink> {
    let (sent, mut requests) = mpsc::unbounded_channel::<Vec<u8>>();
    let (to_device, mut forwarded) = futures::channel::mpsc::unbounded::<Vec<u8>>();
    server.router.0.borrow_mut().insert(dev(CID), to_device);
    let (server, routes) = (server.clone(), routes.clone());
    tokio::task::spawn_local(async move {
        loop {
            let frame = tokio::select! {
                Some(req) = requests.recv() => server.handle(dev(CID), &req).await,
                Some(out) = futures::StreamExt::next(&mut forwarded) => Some(out),
                else => break,
            };
            if let Some(frame) = frame {
                assert!(!routes.on_server_frame(CID, &frame), "kept from windows");
            }
        }
    });
    Arc::new(FakeLink {
        sent,
        up: AtomicBool::new(true),
    })
}

#[tokio::test]
async fn a_session_path_on_the_demux_is_answered_and_receives_what_is_forwarded() {
    local(async {
        let server = service(100);
        let routes = Arc::new(ServerFrameRoutes::new(16));
        let link = serve(&server, &routes);
        let mut path = session_server_path(&routes, link.clone(), link, CID, MemClock::default());
        within(path.publish(key_of(dev(CID))))
            .await
            .expect("published");
        let set = path.devices(Cid(CID)).await.expect("directory");
        assert_eq!(set.devices.0.len(), 1);
        let env = sealed(dev(CID), dev(CID), 1);
        let outcome = path.forward(dev(CID), env.clone()).await.expect("sent");
        assert_eq!(outcome, ForwardOutcome::Forwarded);
        let got = within(path.recv())
            .await
            .expect("forwarded back to this device");
        assert_eq!(got, env.to_frame());
    })
    .await
}

#[tokio::test]
async fn a_session_path_is_down_while_its_link_is() {
    local(async {
        let server = service(100);
        let routes = Arc::new(ServerFrameRoutes::new(16));
        let link = serve(&server, &routes);
        let clock = MemClock::default();
        let mut path = session_server_path(&routes, link.clone(), link.clone(), CID, clock);
        assert!(matches!(path.health(), LinkHealth::Up { .. }));
        link.up.store(false, Ordering::SeqCst);
        assert!(matches!(path.health(), LinkHealth::Down { .. }));
        let err = path.publish(key_of(dev(CID))).await.expect_err("link down");
        assert!(citadel_multipath::LinkError::is_down(&err));
    })
    .await
}
