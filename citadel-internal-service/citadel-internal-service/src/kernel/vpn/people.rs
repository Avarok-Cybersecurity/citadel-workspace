//! A person of the workspace as the VPN server of another (docs/plans/vpn/03 §3.6): what their
//! computer proved and offers, what an account agrees to with it, and whether it may still be
//! used. The identity is the one the key exchange proved; the name shown is the contact's, never
//! the label their computer gives its offer.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnOfferedServer, VpnServerSource, VpnStopReason};
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::RecordsOffer;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use tokio::sync::watch;

use super::consents::{self, Consents};
use super::my_records::MyRecords;
use super::tunnel::ports::NotTaken;
use super::usable::{offer_in, Heard};
use crate::kernel::conversations::kv::ConversationKv;
use crate::kernel::{CitadelWorkspaceService, Connection};

/// What an account agrees to when it agrees to a person's server.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub(crate) struct Terms {
    /// The identity their computer proved, as hex.
    pub(crate) identity: String,
}

impl Terms {
    /// Whether who agreed to these agreed to `now` too. What may be recorded is agreed to apart
    /// (`my_records`).
    pub(crate) fn cover(&self, now: &Terms) -> bool {
        self.identity == now.identity
    }
}

/// The terms a peer offers this account now, or why there are none.
pub(super) fn terms_of(heard: Heard<'_>) -> Result<Terms, NotTaken> {
    let hello = heard.hello.ok_or(NotTaken::NotYet)?;
    if offer_in(hello).is_none() || !hello.vpn_roles().server {
        return Err(NotTaken::Unusable(VpnStopReason::NoLongerOffered));
    }
    let proved = heard
        .proved
        .ok_or(NotTaken::Unusable(VpnStopReason::ServerChanged))?;
    Ok(Terms {
        identity: hex::encode(proved),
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
    let listed = conn.vpn_servers.cids();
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
        records: super::advertised::records(consents.records.kept_by(person.states)),
        states: super::advertised::states(person.states),
        records_due: consents.records.due(person.cid, person.states),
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

/// Whether person `server`'s computer, of which this was `heard`, may be used as `agreed`, keeping
/// what it states of an account that lets servers keep `mine`.
pub(super) fn vet(
    (server, heard): (u64, Heard<'_>),
    agreed: &Agreed,
    mine: &MyRecords,
) -> Result<(), NotTaken> {
    // The offer may only be late: a server that ended it says so itself.
    let now = terms_of(heard).map_err(|why| match why {
        NotTaken::Unusable(VpnStopReason::NoLongerOffered) => NotTaken::NotYet,
        why => why,
    });
    let changed = NotTaken::Unusable(VpnStopReason::ServerChanged);
    match agreed {
        // An agreement taken back is over at once.
        Agreed::To(None) => return Err(changed),
        Agreed::To(Some(terms)) => {
            if !terms.cover(&now?) {
                return Err(changed);
            }
        }
        Agreed::InFile => drop(now?),
    }
    let offer = heard.hello.and_then(offer_in);
    offer.map_or(Ok(()), |offer| keeps_as_agreed(mine, server, offer.records))
}

/// Whether `server`, which states `stated`, keeps no more of an account than `mine` lets it.
pub(super) fn keeps_as_agreed(
    mine: &MyRecords,
    server: u64,
    stated: RecordsOffer,
) -> Result<(), NotTaken> {
    match mine.due(server, stated) {
        None => Ok(()),
        Some(days) => {
            log::warn!(target: "citadel", "[VPN] {server} is not used: it would keep this account's connections for {days} days, which was not agreed to");
            Err(NotTaken::Unusable(VpnStopReason::KeepsMoreRecords))
        }
    }
}

/// What each account agreed to, as its store holds it: a tunnel asks this at each attempt, and
/// hears of a change of what may be recorded while it runs.
#[derive(Debug, Default)]
pub(crate) struct People(Mutex<HashMap<u64, Held>>);

#[derive(Debug)]
struct Held {
    people: BTreeMap<u64, Terms>,
    records: watch::Sender<MyRecords>,
}

impl Default for Held {
    fn default() -> Self {
        Self {
            people: BTreeMap::new(),
            records: watch::channel(MyRecords::default()).0,
        }
    }
}

impl People {
    /// Reads what account `cid` agreed to. Unreadable, it agreed to nobody and to no record.
    pub(crate) async fn read(&self, cid: u64, store: &dyn ConversationKv) {
        let consents = consents::load(store).await.unwrap_or_else(|why| {
            log::error!(target: "citadel", "[VPN] {cid}'s consents are unreadable, so no person's server is used: {why:?}");
            Consents::default()
        });
        let mut accounts = self.0.lock();
        let held = accounts.entry(cid).or_default();
        held.people = consents.people;
        let now = consents.records;
        held.records
            .send_if_modified(|last| std::mem::replace(last, now.clone()) != now);
    }

    /// What account `cid` lets servers keep of it, now and as it changes.
    pub(crate) fn records(&self, cid: u64) -> watch::Receiver<MyRecords> {
        self.0.lock().entry(cid).or_default().records.subscribe()
    }

    pub(crate) fn agreed(&self, cid: u64, person: u64) -> Agreed {
        let accounts = self.0.lock();
        Agreed::To(
            accounts
                .get(&cid)
                .and_then(|held| held.people.get(&person))
                .cloned(),
        )
    }
}

#[cfg(test)]
#[path = "people_tests.rs"]
mod tests;
