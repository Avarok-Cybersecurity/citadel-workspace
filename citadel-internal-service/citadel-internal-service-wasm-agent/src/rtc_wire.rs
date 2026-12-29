//! The WebRTC bridge's messages, on the MessagePort between this worker and the page that holds
//! its `RTCPeerConnection`s. The TypeScript mirror is
//! typescript-client/src/transport/rtc-page-host.ts.
//!
//! Requests the page answers carry an `id`, and the page replies to each exactly once. Channel
//! bytes travel as transferred `ArrayBuffer`s and are built by hand in `rtc_bridge.rs`
//! (`{op:'send', peer, channel, data}` out, `{kind:'message', peer, channel, data}` in), so they
//! never pass through serde.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WireChannel {
    Reliable,
    Unreliable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WireRole {
    Initiator,
    Responder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WireIceServer {
    pub urls: Vec<String>,
    pub username: Option<String>,
    pub credential: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WireCandidate {
    pub candidate: String,
    pub sdp_mid: Option<String>,
    pub sdp_mline_index: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WireDescription {
    pub sdp: String,
    pub ice_candidates: Vec<WireCandidate>,
}

/// Where a connected peer's traffic goes: between the two devices, through one TURN relay, or
/// through one at each end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WireRoute {
    Direct,
    Relayed,
    RelayedBoth,
}

/// The TURN server a page's half of a route runs on, as its browser reports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WireRelay {
    /// The URL it was configured with; some browsers give none.
    pub url: Option<String>,
    pub transport: Option<WireTurnTransport>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WireTurnTransport {
    Udp,
    Tcp,
    Tls,
}

/// A failure the protocol names, beside a reply's error text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum WireFailure {
    /// The page found no ICE candidate within the deadline it was given.
    NoIceCandidates { deadline_ms: u32 },
}

/// From the worker. `Create` and the closes are not answered; the rest are, by `id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum ToPage {
    Create {
        peer: u32,
        ice_servers: Vec<WireIceServer>,
        /// Gather relayed candidates only: the peer must not learn this device's addresses.
        relay_only: bool,
        role: WireRole,
        unreliable: bool,
        /// How long the page may gather before it has found an ICE candidate; past it, the
        /// `offer` or `accept` fails with [`WireFailure::NoIceCandidates`].
        gather_deadline_ms: u32,
        /// Whether this worker takes [`FromPage::RoundTrip`]; a page from before it says none.
        round_trips: bool,
    },
    Offer {
        id: u32,
        peer: u32,
    },
    Accept {
        id: u32,
        peer: u32,
        offer: WireDescription,
    },
    Answer {
        id: u32,
        peer: u32,
        answer: WireDescription,
    },
    /// Answered once the channel is open.
    Open {
        id: u32,
        peer: u32,
        channel: WireChannel,
    },
    /// Answered with the route in use, once a channel is open; and with this end's relay when
    /// `with_relay` asks for it, by a page that knows the question.
    Route {
        id: u32,
        peer: u32,
        with_relay: bool,
    },
    CloseChannel {
        peer: u32,
        channel: WireChannel,
    },
    Close {
        peer: u32,
    },
}

/// From the page, apart from `message` (see the module documentation).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum FromPage {
    /// The answer to request `id`: an error, or success with the description an `offer` or
    /// `accept` produced, or the route a `route` asked for (`null` for the others).
    Reply {
        id: u32,
        error: Option<String>,
        /// What the error was, when the protocol names it (`null` otherwise, and on success).
        failure: Option<WireFailure>,
        description: Option<WireDescription>,
        route: Option<WireRoute>,
        /// This end's relay, when it was asked for and the route starts on one. A page from
        /// before the question leaves it out.
        #[serde(default)]
        relay: Option<WireRelay>,
    },
    /// The browser has sent one more of the datagrams the worker gave this peer, or refused it.
    /// One for each, so the worker knows how many still wait here.
    Sent {
        peer: u32,
    },
    /// The connection's round trip while datagrams are sent, as the browser measures it.
    RoundTrip {
        peer: u32,
        millis: u32,
    },
    Closed {
        peer: u32,
        channel: WireChannel,
    },
    Error {
        peer: u32,
        channel: WireChannel,
        reason: String,
    },
}

#[cfg(test)]
#[path = "rtc_wire_tests.rs"]
mod tests;
