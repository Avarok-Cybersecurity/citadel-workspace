//! The postMessage envelope between the page and this worker. A frame's `data` is the
//! InternalServicePayload JSON a loopback WebSocket carries as one text message, so the
//! page's WASM client is the same over either carrier. The TypeScript mirror is
//! typescript-client/src/transport/agent-envelope.ts.

use crate::config::AgentConfig;
use citadel_internal_service::NetworkChange;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PageToAgent {
    /// Exactly once, first.
    Start {
        config: AgentConfig,
    },
    Frame {
        data: String,
    },
    /// To a standby only: one handover request, as the JS object the page built (u64 as
    /// BigInt, bytes as Uint8Array), never JSON.
    Handover {
        request: Box<InternalServiceRequest>,
    },
    /// What the browser knows of a network change, which a worker cannot watch for itself:
    /// the agent's supervisor hears it as one (citadel-internal-service supervisor hints.rs).
    NetworkHint {
        reason: NetworkHintReason,
    },
}

/// Why the page thinks the network may have changed. Each is only a hint.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NetworkHintReason {
    /// The browser's `online` event.
    Online,
    /// The browser's `offline` event.
    Offline,
    /// `navigator.connection`'s `change` event, where the browser has one.
    ConnectionChanged,
    /// The page became visible again: a phone may have changed networks while it was hidden
    /// and the worker frozen, with no event delivered.
    Shown,
}

impl NetworkHintReason {
    /// Only `offline` says there is no network to try.
    pub fn change(self) -> NetworkChange {
        match self {
            Self::Offline => NetworkChange::Lost,
            Self::Online | Self::ConnectionChanged | Self::Shown => NetworkChange::MaybeBack,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AgentToPage {
    /// The node is built and the agent is taking frames.
    Ready,
    Frame {
        data: String,
    },
    /// The agent cannot continue; the page must start a new worker.
    Fatal {
        reason: String,
    },
    /// Another agent in this origin (another tab's) runs over the same store, and did not let
    /// it go in time. This one never started: the page uses that agent, through the tab that
    /// holds it, rather than a second one over the same accounts.
    StoreHeld {
        store: String,
    },
    /// A standby's answer to `Handover`.
    Handover {
        response: Box<InternalServiceResponse>,
    },
    /// An active agent over a browser store found the installed agent's writer lease
    /// unexpired: it never started, and the page reaches the installed agent instead.
    LeaseHeld {
        reason: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_wire_shapes_are_the_ones_the_page_expects() {
        assert_eq!(
            serde_json::to_value(AgentToPage::Ready).unwrap(),
            json!({"kind": "ready"})
        );
        assert_eq!(
            serde_json::to_value(AgentToPage::Frame { data: "{}".into() }).unwrap(),
            json!({"kind": "frame", "data": "{}"})
        );
        assert_eq!(
            serde_json::to_value(AgentToPage::Fatal { reason: "x".into() }).unwrap(),
            json!({"kind": "fatal", "reason": "x"})
        );
        assert_eq!(
            serde_json::to_value(AgentToPage::StoreHeld { store: "s".into() }).unwrap(),
            json!({"kind": "store_held", "store": "s"})
        );
    }

    #[test]
    fn a_page_frame_and_start_parse() {
        let frame: PageToAgent =
            serde_json::from_value(json!({"kind": "frame", "data": "a"})).unwrap();
        assert!(matches!(frame, PageToAgent::Frame { ref data } if data == "a"));
        let start: PageToAgent = serde_json::from_value(json!({"kind": "start", "config": {
            "stun_servers": ["a:1", "b:2", "c:3"], "backend": {"kind": "in_memory"},
            "server_certificate": "required", "store_lock_wait_ms": 1,
            "role": {"kind": "active", "lease_ttl_ms": 1}, "webrtc": "none",
            "direct_path": {"probe_interval_ms": 2000, "probe_timeout_ms": 10000, "ack_timeout_ms": 10000},
            "tenant_host_suffix": ".work.avarok.net"}}))
        .unwrap();
        assert!(matches!(start, PageToAgent::Start { .. }));
    }

    #[test]
    fn only_offline_says_there_is_no_network_to_try() {
        use NetworkHintReason::*;
        assert_eq!(Offline.change(), NetworkChange::Lost);
        for reason in [Online, ConnectionChanged, Shown] {
            assert_eq!(reason.change(), NetworkChange::MaybeBack, "{reason:?}");
        }
    }

    #[test]
    fn a_network_hint_parses_with_each_reason() {
        for (text, reason) in [
            ("online", NetworkHintReason::Online),
            ("offline", NetworkHintReason::Offline),
            ("connection_changed", NetworkHintReason::ConnectionChanged),
            ("shown", NetworkHintReason::Shown),
        ] {
            let hint: PageToAgent =
                serde_json::from_value(json!({"kind": "network_hint", "reason": text})).unwrap();
            assert!(
                matches!(hint, PageToAgent::NetworkHint { reason: r } if r == reason),
                "{text}"
            );
        }
        assert!(serde_json::from_value::<PageToAgent>(
            json!({"kind": "network_hint", "reason": "unplugged"})
        )
        .is_err());
    }

    #[test]
    fn anything_else_is_refused() {
        for bad in [
            json!({"kind": "frame", "data": 1}),
            json!({"kind": "stop"}),
            json!("frame"),
        ] {
            assert!(
                serde_json::from_value::<PageToAgent>(bad.clone()).is_err(),
                "{bad}"
            );
        }
    }
}
