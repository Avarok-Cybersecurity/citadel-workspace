//! A call's re-dial (requests/media/redial.rs) ends the contact's link and dials it anew. When
//! that dial fails, the supervisor dials the contact again.
//!
//! The re-dial took the contact out of the session's peers without a word to the supervisor. It
//! went on counting the contact as connected, and nobody dialled it again until something else
//! ended the link that no longer was: messages waited beside a contact shown as online.

use crate::common;
use crate::supervised::{connect_peers, pair_with, Pair, Window};
use crate::support::expect;
use citadel_internal_service::kernel::test_seams::{DialSeam, InProtocol};
use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::P2pPathStatus;
use futures::future::BoxFuture;
use futures::FutureExt;
use std::error::Error;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, watch, Semaphore};
use uuid::Uuid;

/// The supervisor's first waits are 1 and 2 s; a dial to a contact who is away answers in seconds.
const WITHIN: Duration = Duration::from_secs(30);

/// Says when a dial is about to be posted, and holds it until it is let go.
struct SeenDials {
    seen: mpsc::UnboundedSender<u64>,
    go: Arc<Semaphore>,
}

impl DialSeam for SeenDials {
    fn before_post(&self, _cid: u64, peer: u64, _held: InProtocol) -> BoxFuture<'static, ()> {
        let _ = self.seen.send(peer);
        let go = self.go.clone();
        async move { go.acquire().await.expect("never closed").forget() }.boxed()
    }

    fn before_answer(
        &self,
        _cid: u64,
        _peer: u64,
        _path: watch::Receiver<P2pPathStatus>,
    ) -> BoxFuture<'static, ()> {
        async {}.boxed()
    }
}

/// A window's call: asked again each second, as a window does while its path is looked for, until
/// the agent dials the contact.
async fn call_until_dialled(
    window: &mut Window,
    peer_cid: u64,
    dials: &mut mpsc::UnboundedReceiver<u64>,
) -> Result<Option<u64>, Box<dyn Error>> {
    loop {
        let open = InternalServiceRequest::MediaOpen {
            request_id: Uuid::new_v4(),
            cid: window.cid,
            peer_cid,
            turn: None,
            take_over: false,
            call_id: None,
        };
        common::send(&mut window.sink, open).await?;
        if let Ok(dialled) = tokio::time::timeout(Duration::from_secs(1), dials.recv()).await {
            return Ok(dialled);
        }
    }
}

/// `a`'s call has ended the link and its re-dial is held until `go`.
struct Redialling {
    pair: Pair,
    dials: mpsc::UnboundedReceiver<u64>,
    go: Arc<Semaphore>,
}

impl Redialling {
    async fn begun() -> Result<Self, Box<dyn Error>> {
        let (seen, mut dials) = mpsc::unbounded_channel();
        let go = Arc::new(Semaphore::new(0));
        let seam = Arc::new(SeenDials {
            seen,
            go: go.clone(),
        });
        let mut pair = pair_with(Some(AGENT_SUPERVISOR), None, |kernel| {
            kernel.with_dial_seam(seam)
        })
        .await?;
        let b = pair.b.cid;
        // The first dial, with UDP off: the link cannot carry a call.
        go.add_permits(1);
        connect_peers(&mut pair).await?;
        assert_eq!(dials.recv().await, Some(b));
        let redial =
            tokio::time::timeout(WITHIN, call_until_dialled(&mut pair.a, b, &mut dials)).await??;
        assert_eq!(redial, Some(b), "the call re-dials the link");
        // The windows hear that the link is gone, not only that the call must wait.
        expect(&mut pair.a.stream, |r| {
            matches!(r, InternalServiceResponse::DisconnectNotification(n) if n.peer_cid == Some(b))
                .then_some(())
        })
        .await?;
        Ok(Self { pair, dials, go })
    }

    /// `b` signs out, then the held re-dial goes: it finds nobody.
    async fn fails(&mut self) -> Result<(), Box<dyn Error>> {
        let (request_id, cid) = (Uuid::new_v4(), self.pair.b.cid);
        let sign_out = InternalServiceRequest::Disconnect { request_id, cid };
        answer(&mut self.pair.b, request_id, sign_out).await?;
        self.go.add_permits(1);
        Ok(())
    }

    async fn dialled_again(&mut self) -> Option<u64> {
        tokio::time::timeout(WITHIN, self.dials.recv())
            .await
            .ok()
            .flatten()
    }
}

async fn answer(
    window: &mut Window,
    request_id: Uuid,
    request: InternalServiceRequest,
) -> Result<InternalServiceResponse, Box<dyn Error>> {
    common::send(&mut window.sink, request).await?;
    expect(&mut window.stream, |r| {
        (r.request_id() == Some(&request_id)).then_some(r)
    })
    .await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_redial_that_fails_is_dialled_again() -> Result<(), Box<dyn Error>> {
    let mut redialling = Redialling::begun().await?;
    redialling.fails().await?;
    let b = redialling.pair.b.cid;
    assert_eq!(
        redialling.dialled_again().await,
        Some(b),
        "the re-dial failed and nobody dialled {b} again"
    );
    Ok(())
}

/// The person ends the connection while the agent dials it: that is their decision, and the
/// failure of the dial does not undo it.
#[tokio::test(flavor = "multi_thread")]
async fn a_contact_released_during_the_redial_is_left_alone() -> Result<(), Box<dyn Error>> {
    let mut redialling = Redialling::begun().await?;
    let (request_id, b) = (Uuid::new_v4(), redialling.pair.b.cid);
    let cid = redialling.pair.a.cid;
    let release = InternalServiceRequest::PeerDisconnect {
        request_id,
        cid,
        peer_cid: b,
    };
    answer(&mut redialling.pair.a, request_id, release).await?;
    redialling.fails().await?;
    assert_eq!(redialling.dialled_again().await, None, "healed regardless");
    Ok(())
}
