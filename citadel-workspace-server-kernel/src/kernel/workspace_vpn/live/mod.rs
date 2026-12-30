//! The server's live record of what each member's own `Hello` says on its client-server lane
//! (docs/plans/vpn/03-roles-and-capabilities.md §3.4: "how the server learns the candidates").
//! Pure: the lane task tells it what it heard, and the record answers which members are VPN
//! servers. A member that never opened a lane, or whose `Hello` does not say `server` with an
//! offer, is never a candidate.

use citadel_proto::constants::{protocol_version_at_least, MEMBER_CONFIRM_SINCE};
use citadel_sdk::citadel_negotiation::{Hello, SettingId, VpnRoles};
use citadel_sdk::vpn::citadel_vpn::{
    AccountSays, Records, RecordsChoice, ServerOffer, VpnHelloBody,
};
use citadel_workspace_types::workspace_vpn::{VpnServerCandidate, VpnServerRecords};
use std::collections::{BTreeMap, HashMap};

/// What one member's `Hello` says about VPN.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct MemberSays {
    pub roles: VpnRoles,
    /// Its offer, read only from a `Hello` with the `SERVER` bit: a body without it says nothing.
    pub offer: Option<ServerOffer>,
    /// Whom it asks to be confirmed to, and the rooms its exit is offered to (07 §7.10); `None`
    /// from an agent older than that.
    pub account: Option<AccountSays>,
}

impl MemberSays {
    /// Reads `hello`. A body this build cannot read is no offer.
    pub fn from_hello(hello: &Hello) -> Self {
        let roles = hello.vpn_roles();
        let body = hello
            .body(SettingId::VPN)
            .and_then(|body| VpnHelloBody::decode(body).ok());
        let confirms = protocol_version_at_least(Some(hello.protocol), MEMBER_CONFIRM_SINCE);
        let (offer, account) = match body {
            Some(body) => (
                body.offer.filter(|_| roles.server),
                body.account.filter(|_| confirms),
            ),
            None => (None, None),
        };
        Self {
            roles,
            offer,
            account,
        }
    }

    fn serves(&self) -> Option<&ServerOffer> {
        self.offer.as_ref().filter(|_| self.roles.server)
    }
}

#[derive(Debug)]
struct Entry {
    user_id: String,
    /// What each live connection says. An account may be signed in on several devices, and one
    /// that serves nobody says nothing for the one that does.
    links: BTreeMap<u64, MemberSays>,
    /// What it served when its last connection ended.
    last: Option<ServerOffer>,
}

impl Entry {
    fn serving(&self) -> Option<(VpnRoles, &ServerOffer)> {
        let mut newest = self.links.values().rev();
        newest.find_map(|says| Some((says.roles, says.serves()?)))
    }

    fn offer(&self) -> Option<&ServerOffer> {
        self.serving().map(|(_, offer)| offer)
    }
}

/// Every member heard since the server started, by account id. A member whose link ended keeps
/// its last word, so the admin's row stays (offline) instead of vanishing.
#[derive(Debug, Default)]
pub struct LiveMembers {
    entries: HashMap<u64, Entry>,
    generations: u64,
}

impl LiveMembers {
    /// A lane opened for `cid`, beside any other connection it has. Returns the generation its
    /// later reports name, which no other lane has.
    pub fn opened(&mut self, cid: u64, user_id: &str) -> u64 {
        self.generations += 1;
        let entry = self.entries.entry(cid).or_insert_with(|| Entry {
            user_id: user_id.to_string(),
            links: BTreeMap::new(),
            last: None,
        });
        drop(entry.links.insert(self.generations, MemberSays::default()));
        self.generations
    }

    /// `cid`'s lane delivered a `Hello`. Whether what it serves changed.
    pub fn heard(&mut self, cid: u64, generation: u64, says: MemberSays) -> bool {
        let Some(entry) = self.entries.get_mut(&cid) else {
            return false;
        };
        let before = entry.offer().cloned();
        let Some(link) = entry.links.get_mut(&generation) else {
            return false;
        };
        *link = says;
        entry.last = None;
        entry.offer() != before.as_ref()
    }

    /// `cid`'s lane ended. Whether a server went offline.
    pub fn ended(&mut self, cid: u64, generation: u64) -> bool {
        let Some(entry) = self.entries.get_mut(&cid) else {
            return false;
        };
        let before = entry.offer().cloned();
        if entry.links.remove(&generation).is_none() || entry.offer() == before.as_ref() {
            return false;
        }
        if entry.offer().is_none() {
            entry.last = before;
        }
        true
    }

    /// The offer of `cid` while a lane of its is open whose `Hello` says `server`.
    pub fn offering(&self, cid: u64) -> Option<(VpnRoles, &ServerOffer)> {
        self.entries.get(&cid)?.serving()
    }

    /// Every member whose last `Hello` said `server` with an offer, by account id.
    pub fn candidates(&self) -> Vec<VpnServerCandidate> {
        let mut rows: Vec<VpnServerCandidate> = self
            .entries
            .iter()
            .filter_map(|(cid, entry)| {
                let online = entry.offer();
                let offer = online.or(entry.last.as_ref())?;
                Some(VpnServerCandidate {
                    cid: *cid,
                    label: offer.label.clone(),
                    operator: entry.user_id.clone(),
                    region: offer.region.clone(),
                    records: records(offer.records.outcome(RecordsChoice::ServerSetting)),
                    online: online.is_some(),
                })
            })
            .collect();
        rows.sort_by_key(|row| row.cid);
        rows
    }
}

fn records(records: Records) -> VpnServerRecords {
    match records {
        Records::Counts => VpnServerRecords::Counts,
        Records::Connections { days } => VpnServerRecords::Connections { days },
    }
}

#[cfg(test)]
mod tests;
