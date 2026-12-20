//! The offers' exchange (P2P.md §3, Issue), on the pair's coordination endpoint, whose frames are
//! sealed under the pair's own P2P ratchet: the server relaying them can neither read nor alter
//! them. Off the critical path: the pair is carried meanwhile, and a pair whose exchange fails
//! carries on as before v3.

use super::end::{EndTerms, LinkEnd};
use super::seed::ResumeSeed;
use crate::proto::link::reattach::v3::chain::Challenge;
use crate::proto::link::reattach::v3::transcript::generate;
use crate::proto::link::reattach::v3::wire::ResumeSigScheme;
use crate::proto::link::ManagedLinks;
use crate::proto::peer::coordination::P2P_RESUME_OFFER;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::session_resume::{random_bytes, ResumeToken};
use citadel_io::time::timeout;
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use netbeam::sync::network_endpoint::NetworkEndpoint;

/// The scheme every v3 end registers today (CRYPTO.md §2).
const SCHEME: ResumeSigScheme = ResumeSigScheme::FnDsa512Pornin03;

/// This end's terms: the node's grace and resume rate, a first link and a token from the platform
/// CSPRNG, and a fresh resume keypair. `latest` is this end's P2P ratchet version now.
fn terms(links: &ManagedLinks, latest: u32) -> Option<EndTerms> {
    let keys = generate(SCHEME)
        .inspect_err(|err| log::warn!(target: "citadel", "No P2P resume key: {err}"))
        .ok()?;
    Some(EndTerms {
        grace: links.reattach_grace(),
        seal_deadline: links.policy().seal_deadline,
        rate: links.policy().resume,
        c0: Challenge(random_bytes()),
        token: ResumeToken::generate(),
        latest,
        keys,
        now: links.clock().now(),
    })
}

/// Exchanges this end's offer for its peer's, and holds the link's resumption on `cell` once
/// both are in. Nothing is held when either end sends no offer or a refused one.
pub(crate) async fn exchange(
    app: &NetworkEndpoint,
    cell: &P2pPathCell,
    seed: ResumeSeed,
    links: &ManagedLinks,
    latest: u32,
) {
    held(app, cell, seed, terms(links, latest)).await;
    cell.move_slot().settle_resumption();
}

async fn held(
    app: &NetworkEndpoint,
    cell: &P2pPathCell,
    seed: ResumeSeed,
    terms: Option<EndTerms>,
) {
    let Some(terms) = terms else {
        return;
    };
    let (mut end, offer) = LinkEnd::new(seed.link, seed.side, (seed.own, seed.peer), terms);
    let topic = app.on(P2P_RESUME_OFFER);
    match timeout(P2P_STAGE_TIMEOUT, topic.sync_exchange_payload(offer)).await {
        Ok(Ok(theirs)) => {
            if end.accept(theirs) {
                cell.move_slot().hold_resumption(end);
            } else {
                log::warn!(target: "citadel", "The peer's P2P resume offer was refused");
            }
        }
        Ok(Err(err)) => {
            log::warn!(target: "citadel", "The P2P resume offers were not exchanged: {err}")
        }
        Err(_) => log::warn!(target: "citadel", "The peer sent no P2P resume offer"),
    }
}
