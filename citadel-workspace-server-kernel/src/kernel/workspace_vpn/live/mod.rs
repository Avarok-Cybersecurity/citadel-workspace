//! The server's live record of what each member's own `Hello` says on its client-server lane
//! (docs/plans/vpn/03-roles-and-capabilities.md §3.4: "how the server learns the candidates").
//! Pure: the lane task tells it what it heard, and the record answers which members are VPN
//! servers. A member that never opened a lane, or whose `Hello` does not say `server` with an
//! offer, is never a candidate.

use citadel_sdk::citadel_negotiation::{Hello, SettingId, VpnRoles};
use citadel_sdk::vpn::citadel_vpn::{Records, ServerOffer, VpnHelloBody};
use citadel_workspace_types::workspace_vpn::{VpnServerCandidate, VpnServerRecords};
use std::collections::HashMap;

/// What one member's `Hello` says about VPN.
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct MemberSays {
    pub roles: VpnRoles,
    /// Its offer, read only from a `Hello` with the `SERVER` bit: a body without it says nothing.
    pub offer: Option<ServerOffer>,
    /// The accounts asking to be its exit's peers (07 §7.10), as it named them.
    pub asks: Option<Vec<u64>>,
}

impl MemberSays {
    /// Reads `hello`. A body this build cannot read is no offer.
    pub fn from_hello(hello: &Hello) -> Self {
        let roles = hello.vpn_roles();
        let body = hello
            .body(SettingId::VPN)
            .and_then(|body| VpnHelloBody::decode(body).ok());
        let (offer, asks) = match body {
            Some(body) => (body.offer.filter(|_| roles.server), body.asks),
            None => (None, None),
        };
        Self { roles, offer, asks }
    }

    fn serves(&self) -> Option<&ServerOffer> {
        self.offer.as_ref().filter(|_| self.roles.server)
    }
}

#[derive(Debug)]
struct Entry {
    user_id: String,
    says: MemberSays,
    online: bool,
    generation: u64,
}

/// Every member heard since the server started, by account id. A member whose link ended keeps
/// its last word, so the admin's row stays (offline) instead of vanishing.
#[derive(Debug, Default)]
pub struct LiveMembers {
    entries: HashMap<u64, Entry>,
    generations: u64,
}

impl LiveMembers {
    /// A lane opened for `cid`. Returns the generation its later reports name; a later link of
    /// the same account replaces it, and the older one's reports are then ignored.
    pub fn opened(&mut self, cid: u64, user_id: &str) -> u64 {
        self.generations += 1;
        let generation = self.generations;
        self.entries.insert(
            cid,
            Entry {
                user_id: user_id.to_string(),
                says: MemberSays::default(),
                online: true,
                generation,
            },
        );
        generation
    }

    /// `cid`'s lane delivered a `Hello`. Whether what it serves changed.
    pub fn heard(&mut self, cid: u64, generation: u64, says: MemberSays) -> bool {
        match self.entries.get_mut(&cid) {
            Some(entry) if entry.generation == generation => {
                let changed = entry.says.serves() != says.serves();
                entry.says = says;
                changed
            }
            _ => false,
        }
    }

    /// `cid`'s lane ended. Whether a server went offline.
    pub fn ended(&mut self, cid: u64, generation: u64) -> bool {
        match self.entries.get_mut(&cid) {
            Some(entry) if entry.generation == generation && entry.online => {
                entry.online = false;
                entry.says.serves().is_some()
            }
            _ => false,
        }
    }

    /// The accounts `cid` last named, while its lane is open.
    pub fn asks(&self, cid: u64) -> Option<&[u64]> {
        let entry = self.entries.get(&cid).filter(|e| e.online)?;
        entry.says.asks.as_deref()
    }

    /// The offer of `cid` while its lane is open and its `Hello` says `server`.
    pub fn offering(&self, cid: u64) -> Option<(VpnRoles, &ServerOffer)> {
        let entry = self.entries.get(&cid).filter(|e| e.online)?;
        Some((entry.says.roles, entry.says.serves()?))
    }

    /// Every member whose last `Hello` said `server` with an offer, by account id.
    pub fn candidates(&self) -> Vec<VpnServerCandidate> {
        let mut rows: Vec<VpnServerCandidate> = self
            .entries
            .iter()
            .filter_map(|(cid, entry)| {
                let offer = entry.says.serves()?;
                Some(VpnServerCandidate {
                    cid: *cid,
                    label: offer.label.clone(),
                    operator: entry.user_id.clone(),
                    region: offer.region.clone(),
                    records: records(offer.records),
                    online: entry.online,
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
