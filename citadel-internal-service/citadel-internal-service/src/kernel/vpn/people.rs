//! A person of the workspace as the VPN server of another (docs/plans/vpn/03 §3.6): what their
//! computer proved and offers, what an account agrees to with it, and whether it may still be
//! used. The identity is the one the key exchange proved; the name shown is the contact's, never
//! the label their computer gives its offer.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnOfferedServer, VpnServerSource, VpnStopReason};
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::{Records, RecordsChoice, RecordsOffer};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

use super::consents::Consents;
use super::tunnel::ports::NotTaken;
use super::usable::{offer_in, Heard};
use crate::kernel::conversations::kv::ConversationKv;
use crate::kernel::{CitadelWorkspaceService, Connection};

/// What an account agrees to when it agrees to a person's server.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub(crate) struct Terms {
    /// The identity their computer proved, as hex.
    pub(crate) identity: String,
    pub(crate) records: Records,
}

impl Terms {
    /// Whether who agreed to these agreed to `now` too: the same identity, keeping no more.
    pub(crate) fn cover(&self, now: &Terms) -> bool {
        let keeps_no_more = match (self.records, now.records) {
            (_, Records::Counts) => true,
            (Records::Counts, Records::Connections { .. }) => false,
            (Records::Connections { days: agreed }, Records::Connections { days }) => {
                days <= agreed
            }
        };
        self.identity == now.identity && keeps_no_more
    }
}

/// The terms a peer offers this account now, or why there are none.
pub(super) fn terms_of(heard: Heard<'_>) -> Result<Terms, NotTaken> {
    let hello = heard.hello.ok_or(NotTaken::NotYet)?;
    let offer = offer_in(hello)
        .filter(|_| hello.vpn_roles().server)
        .ok_or(NotTaken::Unusable(VpnStopReason::NoLongerOffered))?;
    let proved = heard
        .proved
        .ok_or(NotTaken::Unusable(VpnStopReason::ServerChanged))?;
    Ok(Terms {
        identity: hex::encode(proved),
        records: offer.records.outcome(RecordsChoice::ServerSetting),
    })
}

/// A person whose computer offers this account its line now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PersonOffer {
    pub(crate) cid: u64,
    /// The name this account knows them by.
    pub(crate) name: String,
    pub(crate) terms: Terms,
    /// What their computer states of records, whoever uses it.
    pub(crate) states: RecordsOffer,
}

/// The people who offer account `cid` their line now. Whoever offers is named from the account's own
/// records first: the names at hand go with each dropped connection and with the agent.
pub(crate) async fn offering<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Vec<PersonOffer> {
    let offer: Vec<u64> = {
        let sessions = this.server_connection_map.read();
        let heard = sessions.get(&cid).map(|conn| conn.hellos.peers_heard());
        let offers = heard
            .into_iter()
            .flatten()
            .filter(|(_, heard)| terms_of(*heard).is_ok());
        offers.map(|(peer, _)| peer).collect()
    };
    crate::kernel::notices::names::remember_all(this, cid, &offer).await;
    let sessions = this.server_connection_map.read();
    let names = this.peer_username_cache.read();
    let conn = sessions.get(&cid);
    conn.map_or_else(Vec::new, |conn| offering_to(cid, conn, &names))
}

/// The people connected to session `cid` who offer it their line. One the workspace's own list
/// names is the workspace's to offer, and one this account has no name for is left out: nobody
/// could tell whose computer it is.
fn offering_to<R: Ratchet>(
    cid: u64,
    conn: &Connection<R>,
    names: &HashMap<(u64, u64), String>,
) -> Vec<PersonOffer> {
    let listed = super::advertised::listed(conn.vpn_list.as_ref());
    let mut people: Vec<PersonOffer> = conn
        .hellos
        .peers_heard()
        .filter(|(peer, _)| !listed.contains(peer))
        .filter_map(|(peer, heard)| {
            Some(PersonOffer {
                cid: peer,
                name: names.get(&(cid, peer))?.clone(),
                terms: terms_of(heard).ok()?,
                states: offer_in(heard.hello?)?.records,
            })
        })
        .collect();
    people.sort_by_key(|person| person.cid);
    people
}

/// The rows of "Handled by" for `people`.
pub(crate) fn rows(people: &[PersonOffer], consents: &Consents) -> Vec<VpnOfferedServer> {
    let row = |person: &PersonOffer| VpnOfferedServer {
        cid: person.cid,
        label: person.name.clone(),
        region: None,
        source: VpnServerSource::Person,
        records: super::advertised::records(person.terms.records),
        states: super::advertised::states(person.states),
        records_due: super::advertised::due(person.terms.records),
        identity: Some(person.terms.identity.clone()),
        online: true,
        agreed: consents.covers(person.cid, &person.terms),
        new_since_agreed: false,
    };
    people.iter().map(row).collect()
}

/// By what an account uses a person's server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Agreed {
    /// The terms the account agreed to; `None`: none, or it withdrew them.
    To(Option<Terms>),
    /// The start-up file names the server: whoever wrote it agreed.
    InFile,
}

/// Whether a person's server, of which this was `heard`, may be used as `agreed`.
pub(super) fn vet(heard: Heard<'_>, agreed: &Agreed) -> Result<(), NotTaken> {
    // The offer may only be late: a server that ended it says so itself.
    let now = terms_of(heard).map_err(|why| match why {
        NotTaken::Unusable(VpnStopReason::NoLongerOffered) => NotTaken::NotYet,
        why => why,
    });
    let changed = NotTaken::Unusable(VpnStopReason::ServerChanged);
    match agreed {
        Agreed::To(None) => Err(changed),
        Agreed::To(Some(terms)) => match terms.cover(&now?) {
            true => Ok(()),
            false => Err(changed),
        },
        Agreed::InFile => now.map(|_| ()),
    }
}

/// The people each account agreed to, as its store holds them: a tunnel asks this at each attempt.
#[derive(Debug, Default)]
pub(crate) struct People(Mutex<HashMap<u64, BTreeMap<u64, Terms>>>);

impl People {
    /// Reads what account `cid` agreed to. Unreadable, it agreed to nobody.
    pub(crate) async fn read(&self, cid: u64, store: &dyn ConversationKv) {
        let people = match super::consents::load(store).await {
            Ok(consents) => consents.people,
            Err(why) => {
                log::error!(target: "citadel", "[VPN] {cid}'s consents are unreadable, so no person's server is used: {why:?}");
                BTreeMap::new()
            }
        };
        let _was = self.0.lock().insert(cid, people);
    }

    pub(crate) fn agreed(&self, cid: u64, person: u64) -> Agreed {
        let accounts = self.0.lock();
        Agreed::To(accounts.get(&cid).and_then(|p| p.get(&person)).cloned())
    }
}

#[cfg(test)]
#[path = "people_tests.rs"]
mod tests;
