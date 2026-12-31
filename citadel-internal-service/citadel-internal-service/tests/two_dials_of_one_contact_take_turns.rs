//! Two dials of one contact at the same moment, a window's and the agent's own or two windows'.
//! Posted together they displace each other at the server, and neither is answered. So the
//! second is posted only once the first is over, and then says it is connected.

use crate::common::{
    register_p2p, server_info_skip_cert_verification, sessions_on_one_configured_service, setup_log,
};
use crate::supervised::peer_connect;
use citadel_internal_service::kernel::test_seams::{DialSeam, InProtocol};
use citadel_internal_service_types::InternalServiceResponse::{
    self, PeerConnectFailure, PeerConnectNotification, PeerConnectSuccess,
};
use citadel_sdk::prelude::*;
use futures::future::BoxFuture;
use futures::FutureExt;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::error::Error;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc::UnboundedReceiver, watch};

/// How long a dial is held before it is posted: a second one that does not wait gets there too.
const HELD: Duration = Duration::from_secs(1);

/// Whom each account is dialling now, and the most it ever dialled one contact at once.
#[derive(Default)]
struct AtOnce {
    now: Mutex<HashMap<(u64, u64), usize>>,
    most: Mutex<usize>,
}

struct Counted(Arc<AtOnce>);

impl DialSeam for Counted {
    fn before_post(&self, cid: u64, peer_cid: u64, _: InProtocol) -> BoxFuture<'static, ()> {
        let mut now = self.0.now.lock();
        let dials = now.entry((cid, peer_cid)).or_default();
        *dials += 1;
        let mut most = self.0.most.lock();
        *most = (*most).max(*dials);
        tokio::time::sleep(HELD).boxed()
    }

    fn before_answer(
        &self,
        cid: u64,
        peer_cid: u64,
        _: watch::Receiver<P2pPathStatus>,
    ) -> BoxFuture<'static, ()> {
        *self.0.now.lock().entry((cid, peer_cid)).or_default() -= 1;
        async {}.boxed()
    }
}

/// The first of what the agent says that `pick` takes, well within a dial's own time limit.
async fn expect<T>(
    from: &mut UnboundedReceiver<InternalServiceResponse>,
    pick: impl Fn(InternalServiceResponse) -> Option<T>,
) -> Result<T, Box<dyn Error>> {
    let taken = async {
        while let Some(said) = from.recv().await {
            if let Some(picked) = pick(said) {
                return Ok(picked);
            }
        }
        Err("the agent closed the connection".into())
    };
    tokio::time::timeout(Duration::from_secs(20), taken).await?
}

#[tokio::test(flavor = "multi_thread")]
async fn both_are_answered_and_one_connection_is_made() -> Result<(), Box<dyn Error>> {
    setup_log();
    let (server, server_addr) = server_info_skip_cert_verification::<StackedRatchet>();
    drop(tokio::spawn(server));
    let dials = Arc::new(AtOnce::default());
    let seam = Arc::new(Counted(dials.clone()));
    let (_, mut sessions) =
        sessions_on_one_configured_service("take-turns", &[server_addr, server_addr], |service| {
            service.with_dial_seam(seam)
        })
        .await?;
    let mut b = sessions.remove(1);
    let mut a = sessions.remove(0);
    let settings = default_session_security_settings();
    register_p2p(
        &mut a.0, &mut a.1, a.2, &mut b.0, &mut b.1, b.2, settings, None,
    )
    .await?;

    let (cid_a, cid_b) = (a.2, b.2);
    a.0.send(peer_connect(a.2, b.2))?;
    a.0.send(peer_connect(a.2, b.2))?;
    expect(&mut b.1, |r| {
        matches!(r, PeerConnectNotification(n) if (n.cid, n.peer_cid) == (cid_b, cid_a))
            .then_some(())
    })
    .await?;
    b.0.send(peer_connect(b.2, a.2))?;

    let answer = |r| match r {
        PeerConnectSuccess(s) => Some(format!("connected {}", s.peer_cid)),
        PeerConnectFailure(f) => Some(f.message),
        _ => None,
    };
    let first = expect(&mut a.1, answer).await?;
    assert_eq!(first, format!("connected {}", b.2));
    let second = expect(&mut a.1, answer).await?;
    assert_eq!(second, format!("Already connected to peer {}", b.2));
    assert_eq!(
        *dials.most.lock(),
        1,
        "one contact was dialled twice at once"
    );
    Ok(())
}
