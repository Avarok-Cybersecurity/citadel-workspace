//! An account lends its computer's line, and the server that answers its reconnect names no key to
//! hold to the pinned one: whom that server confirms is nobody's word, so the line is lent to
//! nobody and the window is told why (docs/plans/vpn/07-exit.md §7.14).

use crate::a_reconnect_meets_only_the_pinned_server::{server_that, PINNED};
use crate::identity::*;
use crate::support;

use citadel_internal_service::vpn_startup::ExitRole;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::vpn_offer::{
    VpnOffer, VpnOfferEnd, VpnOfferState, VpnOfferView, VpnOfferedTo,
};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::vpn::{exec, ExitEgress, Packet, PacketSink, PacketSource, ReadyExit, Serve};
use futures::channel::mpsc::unbounded;
use futures::SinkExt;
use std::error::Error;
use std::io;
use uuid::Uuid;

/// A line nothing comes back on: setting a real one up needs root.
struct Silent;

struct Halves<A, B>(A, B);

impl<A: PacketSink, B: PacketSource> Serve for Halves<A, B> {
    type Requests = A;
    type Responses = B;
    fn split(self) -> (A, B) {
        (self.0, self.1)
    }
}

impl ExitEgress for Silent {
    fn ready(&self, exit: &ExitRole) -> Result<ReadyExit, String> {
        let exit = exit.clone();
        Ok(Box::new(move |run| {
            let (setup, clients) = exit.setup(run);
            Box::pin(async move {
                let (out, _sent) = unbounded::<Packet>();
                let (_back, responses) = unbounded::<io::Result<Packet>>();
                let line = Halves(out.sink_map_err(io::Error::other), responses);
                Ok(exec(clients, line, setup.policy, setup.recording).await)
            })
        }))
    }
}

fn offer_in(response: InternalServiceResponse) -> Option<VpnOfferView> {
    match response {
        InternalServiceResponse::VpnOffer(view)
        | InternalServiceResponse::VpnOfferNotification(view) => Some(view),
        InternalServiceResponse::VpnOfferFailure(no) => panic!("refused: {no:?}"),
        _ => None,
    }
}

/// Control: leave `server_doubted` out of `reconnect::run` -> the window is told nothing and the
/// line stays lent.
#[tokio::test]
async fn a_server_that_names_no_key_ends_the_lending() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let kept = support::temp_store();
    let (port, route) = spawn_front("127.0.0.1:1".parse()?).await?;
    let first = server_that(true, port, PINNED, &kept).await?;
    *route.lock() = first.bound;
    let store = support::temp_store();
    let lends = |agent: OwnAgent| agent.with_vpn_line(|| Box::new(Silent));
    let (agent, _node) = spawn_identity_agent_configured(&store, lends).await?;
    let (mut sink, mut stream) = open(agent).await?;
    create_identity(&mut sink, &mut stream).await?;
    let request_id = Uuid::new_v4();
    common::send(&mut sink, register_identity(request_id, &first, "alice")).await?;
    let cid = signed_in(&mut stream, request_id).await??.cid;
    let offer = VpnOffer {
        enabled: true,
        to: VpnOfferedTo::Everybody,
        ..VpnOffer::unchosen()
    };
    let set = InternalServiceRequest::SetVpnOffer {
        request_id,
        cid,
        offer: offer.clone(),
    };
    common::send(&mut sink, set).await?;
    let lent = support::expect(&mut stream, offer_in).await?;
    assert_eq!(lent.state, VpnOfferState::On);

    first.stop().await;
    let second = server_that(false, port, PINNED, &kept).await?;
    *route.lock() = second.bound;
    let ended = support::expect(&mut stream, offer_in).await?;
    let because = VpnOfferEnd::ServerNotKnown;
    assert_eq!(ended.state, VpnOfferState::Ended { because });
    assert_eq!(ended.offer, offer, "what was chosen stays");
    for dir in [kept, store] {
        let _ = std::fs::remove_dir_all(dir);
    }
    Ok(())
}
