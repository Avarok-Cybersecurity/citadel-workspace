//! A session that lost its server for longer than the server keeps it signs in again, and the
//! protocol resumes its peer links by proof: no key exchange, the same link. The agent lists
//! such a contact again, so its windows can send to it, and tells no window it went. A link
//! that does not resume ends, its windows are told, and the agent dials the contact again.
//! A contact released meanwhile stays released.
//!
//! Over the real SDK (`carried_contact_support`).

use crate::carried::{pair, Heals, Pair, Routes};
use crate::reconnect;
use crate::support::expect;
use crate::{common, supervised};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

/// How long the contact keeps a link on hold in the tests where the link resumes.
const HOLDS: Duration = Duration::from_secs(120);
/// From the link being back to the contact being reachable: a resume is a few round trips.
const LISTED_WITHIN: Duration = Duration::from_secs(40);
/// A resume nobody answers ends after 30 s.
const RESUME_ENDS_WITHIN: Duration = Duration::from_secs(60);
/// A resume nobody answers ends after 30 s; the dial that follows is the supervisor's.
const DIALLED_AGAIN_WITHIN: Duration = Duration::from_secs(100);

async fn resumed_and_listed(routes: Routes) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(routes, HOLDS, Heals::AsShipped).await?;
    let told_at_the_drop = pair.a_loses_its_server().await?;
    let told_after = pair.a_reaches_b(b"after the outage", LISTED_WITHIN).await?;
    assert!(
        !told_at_the_drop && !told_after,
        "`a`'s window was told `b` went, though their link was kept and resumed"
    );
    assert!(
        !pair.b_is_told_a_went(Duration::from_secs(3)).await,
        "`b`'s window was told `a` went, though their link was kept and resumed"
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_contact_whose_link_resumed_is_listed_again_and_no_window_is_told_it_went(
) -> Result<(), Box<dyn Error>> {
    resumed_and_listed(Routes::Every).await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_contact_told_to_hold_the_link_is_listed_again_under_a_server_that_vouches(
) -> Result<(), Box<dyn Error>> {
    resumed_and_listed(Routes::Vouched).await
}

/// The contact's hold is shorter than the outage: nobody answers the resume. The contact stays
/// listed while the resume is tried, and the windows are told it went when the resume ends.
#[tokio::test(flavor = "multi_thread")]
async fn a_contact_whose_resume_nobody_answers_is_told_gone_when_the_resume_ends(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Routes::Every, Duration::from_secs(3), Heals::AsShipped).await?;
    let told_at_the_drop = pair.a_loses_its_server().await?;
    assert!(
        !told_at_the_drop,
        "`a`'s window was told `b` went before the resume was tried"
    );
    assert!(
        pair.a_is_told_b_went(RESUME_ENDS_WITHIN).await,
        "`a`'s window was never told its link with `b` ended"
    );
    Ok(())
}

/// The contact signed out and in while `a` was away, so its session was never told to hold the
/// link: the server refuses the resume at once.
#[tokio::test(flavor = "multi_thread")]
async fn a_contact_whose_resume_the_server_refuses_is_told_gone_and_dialled_again(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Routes::Vouched, HOLDS, Heals::AsShipped).await?;
    let (server, name_b, cid_b) = (pair.server.to_string(), pair.name_b.clone(), pair.cid_b);
    pair.proxy.refuse(true);
    pair.proxy.sever();
    let _ = reconnect::disconnect(&mut pair.b.0, &mut pair.b.1, cid_b).await?;
    let back = reconnect::connect(&mut pair.b.0, &mut pair.b.1, &server, &name_b).await?;
    assert!(
        matches!(back, InternalServiceResponse::ConnectSuccess(_)),
        "`b` signed in again: {back:?}"
    );
    let told_at_the_drop = pair.a_loses_its_server().await?;
    let told = told_at_the_drop
        | pair
            .a_reaches_b(b"after the refusal", LISTED_WITHIN)
            .await?;
    assert!(told, "`a`'s window was never told its link with `b` ended");
    Ok(())
}

/// A second outage begins the moment the first is over, while the link may still be resuming.
#[tokio::test(flavor = "multi_thread")]
async fn a_contact_carried_through_two_outages_in_a_row_is_reachable_afterwards(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Routes::Every, HOLDS, Heals::AsShipped).await?;
    let _ = pair.a_loses_its_server().await?;
    let _ = pair.a_loses_its_server().await?;
    let _ = pair
        .a_reaches_b(b"after two outages", DIALLED_AGAIN_WITHIN)
        .await?;
    Ok(())
}

/// `a` loses its server and releases `b` while their link is carried; the release is taken.
async fn releases_b_while_carried(pair: &mut Pair) -> Result<(), Box<dyn Error>> {
    let (cid_a, cid_b) = (pair.cid_a, pair.cid_b);
    pair.proxy.refuse(true);
    pair.proxy.sever();
    expect(&mut pair.a.1, |response| {
        matches!(response, InternalServiceResponse::ServerConnectionLost(lost) if lost.cid == cid_a)
            .then_some(())
    })
    .await?;
    let request_id = Uuid::new_v4();
    let release = InternalServiceRequest::PeerDisconnect {
        request_id,
        cid: cid_a,
        peer_cid: cid_b,
    };
    common::send(&mut pair.a.0, release).await?;
    let answer = expect(&mut pair.a.1, |response| {
        (response.request_id() == Some(&request_id)).then_some(response)
    })
    .await?;
    assert!(
        matches!(&answer, InternalServiceResponse::DisconnectNotification(n)
            if n.cid == cid_a && n.peer_cid == Some(cid_b) && n.request_id == Some(request_id)),
        "the release of a carried contact was not taken: {answer:?}"
    );
    pair.proxy.refuse(false);
    Ok(())
}

/// The link the protocol resumes after the release is ended, so the contact hears it went.
#[tokio::test(flavor = "multi_thread")]
async fn a_contact_released_while_its_link_was_carried_is_not_listed_again(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Routes::Every, HOLDS, Heals::Once).await?;
    releases_b_while_carried(&mut pair).await?;
    assert!(
        pair.b_is_told_a_went(Duration::from_secs(60)).await,
        "`b` was never told `a` went: the released contact's link was resumed and kept"
    );
    Ok(())
}

/// Dialled again at once, the contact's new link is not the one the release ends.
#[tokio::test(flavor = "multi_thread")]
async fn a_contact_released_while_carried_and_dialled_again_keeps_its_new_link(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Routes::Every, HOLDS, Heals::Once).await?;
    releases_b_while_carried(&mut pair).await?;
    pair.a_dials_b().await?;
    // Past the release's next look at the link.
    tokio::time::sleep(Duration::from_secs(5)).await;
    let _ = pair
        .a_reaches_b(b"over the new link", Duration::from_secs(10))
        .await?;
    Ok(())
}

/// A dial made while the link is parked and no resume can be tried waits a fixed time, then is
/// answered.
#[tokio::test(flavor = "multi_thread")]
async fn a_dial_of_a_contact_whose_resume_is_never_tried_is_answered() -> Result<(), Box<dyn Error>>
{
    let mut pair = pair(Routes::Every, HOLDS, Heals::Once).await?;
    let (cid_a, cid_b) = (pair.cid_a, pair.cid_b);
    pair.proxy.refuse(true);
    pair.proxy.sever();
    // The session has ended and its link is parked; the server stays out of reach.
    tokio::time::sleep(Duration::from_secs(10)).await;
    common::send(&mut pair.a.0, supervised::peer_connect(cid_a, cid_b)).await?;
    let request = tokio::time::timeout(Duration::from_secs(60), async {
        expect(&mut pair.a.1, |response| match response {
            InternalServiceResponse::PeerConnectSuccess(_)
            | InternalServiceResponse::PeerConnectFailure(_) => Some(()),
            _ => None,
        })
        .await
    });
    request
        .await
        .map_err(|_| "the dial was never answered")?
        .map_err(|err| format!("the dial was never answered: {err}"))?;
    Ok(())
}
