//! A window asks its agent for the session's network view, pins a path for one traffic class
//! and unpins it: the view names the peer and the path its connection is on, each change of a
//! class's selection is reported, and a pin no path could honour is refused.

#[cfg(test)]
mod tests {
    use crate::common::setup_log;
    use crate::common::turn_harness::*;
    use citadel_internal_service_types::{
        InternalServiceRequest, InternalServiceResponse, NodeKind, P2pPathReport, PathCategory,
        PathSelection, SelectionReason, TrafficClassReport,
    };
    use std::error::Error;
    use uuid::Uuid;

    fn selection_for(
        peer: u64,
        class: TrafficClassReport,
    ) -> impl FnMut(InternalServiceResponse) -> Option<PathSelection> {
        move |r| match r {
            InternalServiceResponse::PathSelectionNotification(n)
                if n.selection.peer_cid == peer && n.selection.traffic_class == class =>
            {
                Some(n.selection)
            }
            _ => None,
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_view_shows_the_peer_and_a_pin_is_held_until_unpinned() -> Result<(), Box<dyn Error>>
    {
        setup_log();
        let mut agents = two_registered_agents().await?;
        assert_eq!(
            connect(&mut agents, [None, None]).await?,
            [P2pPathReport::Direct; 2]
        );
        let (a, b) = agents.split_at_mut(1);
        let ((tx, rx, cid), (_, _, peer)) = (&mut a[0], &mut b[0]);
        let (cid, peer) = (*cid, *peer);

        tx.send(InternalServiceRequest::GetNetworkTopology {
            request_id: Uuid::new_v4(),
            cid,
        })?;
        let view = next_matching(rx, "the network view", |r| match r {
            InternalServiceResponse::GetNetworkTopologySuccess(s) => Some(s),
            _ => None,
        })
        .await;
        let node = view
            .topology
            .nodes
            .iter()
            .find(|n| n.metadata.cid == Some(peer))
            .expect("the peer's node");
        assert_eq!(node.metadata.kind, NodeKind::Peer);
        assert_eq!(
            node.metadata.peer_path.as_ref().map(|p| p.current),
            Some(PathCategory::Direct)
        );
        // The node's own policy, per class: both start on Direct (the owner's ranking of 2026-12-18).
        let policy = view.topology.policy.as_ref().expect("the session's policy");
        let first = |class| {
            policy
                .classes
                .iter()
                .find(|c| c.traffic_class == class)
                .map(|c| c.order[0])
        };
        assert_eq!(
            first(TrafficClassReport::Unreliable),
            Some(PathCategory::Direct)
        );
        assert_eq!(
            first(TrafficClassReport::Reliable),
            Some(PathCategory::Direct)
        );
        let breaches = &node
            .metadata
            .peer_path
            .as_ref()
            .expect("the peer's path")
            .breaches;
        assert_eq!(breaches.len(), 2, "one per traffic class");
        let reliable = view
            .selections
            .iter()
            .find(|s| s.peer_cid == peer && s.traffic_class == TrafficClassReport::Reliable);
        assert_eq!(
            reliable.map(|s| (s.category, s.pinned)),
            Some((PathCategory::Direct, false))
        );

        let pin = |class, path| InternalServiceRequest::PinPath {
            request_id: Uuid::new_v4(),
            cid,
            peer_cid: peer,
            traffic_class: class,
            path,
        };
        tx.send(pin(TrafficClassReport::Reliable, PathCategory::Direct))?;
        next_matching(rx, "the pin's answer", |r| {
            matches!(r, InternalServiceResponse::PinPathSuccess(_)).then_some(())
        })
        .await;
        let pinned = next_matching(
            rx,
            "the pinned selection",
            selection_for(peer, TrafficClassReport::Reliable),
        )
        .await;
        assert_eq!(
            (pinned.pinned, pinned.reason, pinned.category),
            (true, SelectionReason::Pinned, PathCategory::Direct)
        );
        assert_eq!(
            pinned.warning, None,
            "a working pinned path warns of nothing"
        );

        // Negative: media cannot ride the server relay, so that pin is refused, not held.
        tx.send(pin(
            TrafficClassReport::Unreliable,
            PathCategory::ServerRelay,
        ))?;
        next_matching(rx, "the refused pin", |r| {
            matches!(r, InternalServiceResponse::PinPathFailure(_)).then_some(())
        })
        .await;

        tx.send(InternalServiceRequest::UnpinPath {
            request_id: Uuid::new_v4(),
            cid,
            peer_cid: peer,
            traffic_class: TrafficClassReport::Reliable,
        })?;
        next_matching(rx, "the unpin's answer", |r| {
            matches!(r, InternalServiceResponse::UnpinPathSuccess(_)).then_some(())
        })
        .await;
        let auto = next_matching(
            rx,
            "the automatic selection",
            selection_for(peer, TrafficClassReport::Reliable),
        )
        .await;
        assert_eq!(
            (auto.pinned, auto.reason, auto.category),
            (false, SelectionReason::Unpinned, PathCategory::Direct)
        );
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_session_this_agent_does_not_hold_has_no_view() -> Result<(), Box<dyn Error>> {
        setup_log();
        let mut agents = two_registered_agents().await?;
        let (tx, rx, cid) = &mut agents[0];
        tx.send(InternalServiceRequest::GetNetworkTopology {
            request_id: Uuid::new_v4(),
            cid: *cid ^ 1,
        })?;
        next_matching(rx, "the refusal", |r| {
            matches!(r, InternalServiceResponse::GetNetworkTopologyFailure(_)).then_some(())
        })
        .await;
        Ok(())
    }
}
