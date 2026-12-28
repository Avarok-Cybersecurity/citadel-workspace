//! A resume the agent gave up on reaches the server after the next one stands: the session stays
//! up, heals again, and signs out.
//!
//! Over the real SDK, with a managed server that holds a session whose link dropped. The agent
//! reaches it through a `DelayingProxy` that holds the first resume of a heal, as a path that
//! broke at the agent's end goes on delivering what it was given.

use crate::late_resume::{DelayingProxy, RESUME_MAGIC};
use crate::reconnect::{disconnect, list_peers};
use crate::support::{expect, open, register, spawn_agent, temp_store, username, TIMEOUT};

use async_trait::async_trait;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceResponse, RetryTarget, SupervisorState};
use citadel_sdk::prelude::*;
use std::error::Error;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// A server kernel that notes whether the protocol told it a session's keys have a second holder.
struct NotesTheft(Arc<AtomicBool>);

#[async_trait]
impl<R: Ratchet> NetKernel<R> for NotesTheft {
    fn load_remote(&mut self, _: NodeRemote<R>) -> Result<(), NetworkError> {
        Ok(())
    }

    async fn on_start(&self) -> Result<(), NetworkError> {
        Ok(())
    }

    async fn on_node_event_received(&self, event: NodeResult<R>) -> Result<(), NetworkError> {
        if matches!(event, NodeResult::ResumeTheftSuspected(_)) {
            self.0.store(true, Ordering::SeqCst);
        }
        Ok(())
    }

    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        Ok(())
    }
}

async fn healed(stream: &mut crate::support::Stream, cid: u64) -> Result<(), Box<dyn Error>> {
    let mut heard = Vec::new();
    expect(stream, |response| match response {
        InternalServiceResponse::SupervisorNotification(n)
            if n.cid == cid && n.retrying == Some(RetryTarget::ServerLink) =>
        {
            heard.push(format!("{:?}", n.state));
            (n.state == SupervisorState::Healed).then_some(Ok(()))
        }
        InternalServiceResponse::ServerConnectionLost(lost) if lost.cid == cid => {
            Some(Err("the link was shown as an outage"))
        }
        _ => None,
    })
    .await
    .map_err(|e| format!("heard {heard:?}: {e}"))??;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_resume_that_arrives_after_the_next_one_stands_leaves_the_session_up(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let theft = Arc::new(AtomicBool::new(false));
    let kernel = NotesTheft(theft.clone());
    let (server, server_addr) =
        common::server_test_node_skip_cert_verification::<_, StackedRatchet>(kernel, |_| {});
    tokio::spawn(server);
    let mut proxy = DelayingProxy::start(server_addr).await?;
    let store = temp_store();
    let (agent, _node) = spawn_agent(&store).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &proxy.addr.to_string(), &username()).await??;

    // The link drops, and the first resume of the heal is held on its way to the server.
    proxy.arm();
    proxy.sever();
    proxy.holding(TIMEOUT).await?;
    // That attempt's path breaks at the agent's end; the heal's next resume stands.
    proxy.sever();
    healed(&mut stream, cid).await?;

    // Now the held resume arrives, and the server answers it.
    let answer = proxy.release(TIMEOUT).await?;
    assert!(answer.starts_with(RESUME_MAGIC), "an answer to a resume");
    assert!(
        !theft.load(Ordering::SeqCst),
        "the server took the agent's own late resume for a second holder of its keys"
    );
    let peers = list_peers(&mut sink, &mut stream, cid).await?;
    assert!(
        matches!(peers, InternalServiceResponse::ListAllPeersResponse(_)),
        "the session carries requests: {peers:?}"
    );

    // A resume of the same session still heals it.
    proxy.sever();
    healed(&mut stream, cid).await?;
    let peers = list_peers(&mut sink, &mut stream, cid).await?;
    assert!(
        matches!(peers, InternalServiceResponse::ListAllPeersResponse(_)),
        "the session carries requests after the next heal: {peers:?}"
    );

    // And a sign-out ends it.
    let gone = disconnect(&mut sink, &mut stream, cid).await?;
    assert!(
        matches!(&gone, InternalServiceResponse::DisconnectNotification(n)
            if n.cid == cid && n.peer_cid.is_none() && n.request_id.is_some()),
        "the sign-out was answered: {gone:?}"
    );
    assert!(!theft.load(Ordering::SeqCst));
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
