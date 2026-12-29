//! A WebRTC end that says what a test tells it to.

use std::collections::VecDeque;
use std::io;
use std::sync::Mutex;
use std::time::Duration;

use citadel_io::tokio;
use citadel_wire::udp_traversal::turn_relay::{RelayChoice, TurnRelayIdentity};
use citadel_wire::udp_traversal::webrtc_types::RtcRoute;

use super::end::{SessionDescription, WebRtcEnd};
use crate::proto::peer::p2p_ice_plan::IcePlan;

/// An end whose route and datagram channel are what a test says; nothing else is asked of it.
pub(super) struct Scripted {
    routes: Mutex<VecDeque<io::Result<RtcRoute>>>,
    datagrams: Mutex<Option<io::Result<()>>>,
}

/// `routes` are what it says it is on, one each time it is asked; after them it cannot tell.
pub(super) fn scripted(
    routes: Vec<io::Result<RtcRoute>>,
    datagrams: Option<io::Result<()>>,
) -> Scripted {
    Scripted {
        routes: Mutex::new(routes.into()),
        datagrams: Mutex::new(datagrams),
    }
}

fn unused<T>() -> io::Result<T> {
    Err(io::Error::other("not part of this test"))
}

impl WebRtcEnd for Scripted {
    const SETTLES: Duration = Duration::ZERO;
    type Stream = tokio::io::DuplexStream;

    async fn create_offer(&mut self) -> io::Result<SessionDescription> {
        unused()
    }
    async fn accept_offer(&mut self, _: SessionDescription) -> io::Result<SessionDescription> {
        unused()
    }
    async fn apply_answer(&mut self, _: SessionDescription) -> io::Result<()> {
        unused()
    }
    async fn open_stream(&mut self) -> io::Result<Self::Stream> {
        unused()
    }
    async fn open_datagrams(
        &mut self,
    ) -> io::Result<crate::proto::misc::udp_internal_interface::UdpSplittableTypes> {
        let outcome = self.datagrams.lock().unwrap().take();
        match outcome {
            Some(Err(err)) => Err(err),
            // Pending for ever: the timeout is what is tested.
            None => std::future::pending().await,
            Some(Ok(())) => unused(),
        }
    }
    async fn route(&mut self) -> io::Result<RtcRoute> {
        let route = self.routes.lock().unwrap().pop_front();
        route.unwrap_or_else(unused)
    }
    fn start_again(&mut self, _: IcePlan, _: bool) {}
    async fn uprooted(&mut self) {
        std::future::pending().await
    }
    async fn relay(&mut self) -> RelayChoice {
        RelayChoice {
            relay: Some(TurnRelayIdentity::new("the script's", None).unwrap()),
            ..RelayChoice::default()
        }
    }
}
