//! A window opens the network view before its peer is connected, then the pair connects and its
//! path changes. The window does not ask again: the agent pushes the graph and the selection, and
//! the open view shows the peer on Direct. A view the agent stopped updating would still show
//! the peer unconnected, and fails here.

#[cfg(test)]
mod tests {
    use crate::common::network_view::{peer_path, split_view, view_settles, PUSH_BOUND};
    use crate::common::setup_log;
    use crate::common::turn_harness::*;
    use citadel_internal_service_types::{
        InternalServiceRequest, InternalServiceResponse, P2pPathReport, PathCategory,
        TrafficClassReport,
    };
    use std::error::Error;
    use tokio::sync::mpsc::unbounded_channel;
    use uuid::Uuid;

    /// Twice the emitter's own look (`emit::LOOK_EVERY`, 2 s).
    const QUIET: std::time::Duration = std::time::Duration::from_secs(4);

    #[tokio::test(flavor = "multi_thread")]
    async fn an_open_view_follows_the_peer_onto_direct() -> Result<(), Box<dyn Error>> {
        setup_log();
        let mut agents = two_registered_agents().await?;
        let (cid, peer) = (agents[0].2, agents[1].2);
        // `connect` refuses what it does not expect; the view's own messages go to the view alone.
        let stream = std::mem::replace(&mut agents[0].1, unbounded_channel().1);
        let (for_connect, mut view) = split_view(stream, cid);
        agents[0].1 = for_connect;

        agents[0]
            .0
            .send(InternalServiceRequest::GetNetworkTopology {
                request_id: Uuid::new_v4(),
                cid,
                once: None,
            })?;
        let opened = next_matching(&mut view, "the view before the connect", |r| match r {
            InternalServiceResponse::GetNetworkTopologySuccess(s) => Some(s),
            _ => None,
        })
        .await;
        assert_ne!(
            peer_path(&opened.topology, peer),
            Some(PathCategory::Direct),
            "before the connect, the answer cannot already show the peer on Direct"
        );

        assert_eq!(
            connect(&mut agents, [None, None]).await?,
            [P2pPathReport::Direct; 2]
        );
        // Everything from here on was pushed: the window asked once, before the path existed.
        let (_, selection) = view_settles(
            &mut view,
            peer,
            TrafficClassReport::Reliable,
            PathCategory::Direct,
            PUSH_BOUND,
        )
        .await;
        assert!(!selection.pinned);
        Ok(())
    }
    /// A chat header reads the pins as they are and shows no network: it starts no pushes, which
    /// would otherwise run for every chat opened. The control is the view above.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_window_that_asks_once_is_sent_nothing_more() -> Result<(), Box<dyn Error>> {
        setup_log();
        let mut agents = two_registered_agents().await?;
        let cid = agents[0].2;
        let stream = std::mem::replace(&mut agents[0].1, unbounded_channel().1);
        let (for_connect, mut view) = split_view(stream, cid);
        agents[0].1 = for_connect;
        agents[0]
            .0
            .send(InternalServiceRequest::GetNetworkTopology {
                request_id: Uuid::new_v4(),
                cid,
                once: Some(true),
            })?;
        next_matching(&mut view, "the answer", |r| {
            matches!(r, InternalServiceResponse::GetNetworkTopologySuccess(_)).then_some(())
        })
        .await;
        connect(&mut agents, [None, None]).await?;
        let pushed = tokio::time::timeout(QUIET, view.recv()).await;
        assert!(pushed.is_err(), "pushed {pushed:?}");
        Ok(())
    }
}
