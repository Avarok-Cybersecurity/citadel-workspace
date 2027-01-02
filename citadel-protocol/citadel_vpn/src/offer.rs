//! What a node whose role is `server` says about itself in its `Hello` (docs/plans/vpn/
//! 03-roles-and-capabilities.md §3.3), and the VPN setting's whole `Hello` body (§3.4). A build
//! without the feature never reads one: it is opaque bytes for a setting that build does not list.

use serde::{Deserialize, Serialize};
use sha3::{Digest, Sha3_256};
use std::net::IpAddr;

use crate::frame::RecordsChoice;
use crate::list::SignedAdvertisedList;
use crate::net::IpNet;
use citadel_types::proto::volunteer::{Bound, ResourceLimit};

/// The tunnel's MTU on every platform: the smallest IPv6 allows (04 §4.5).
pub const VPN_MTU: u16 = 1280;

/// What a server routes to.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Serves {
    Internet,
    Networks(Vec<IpNet>),
}

/// What a server keeps about a client's traffic (07 §7.7). The operator's own statement.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Records {
    /// Byte counts per account, and nothing else.
    Counts,
    /// Time, account, destination and bytes of each connection, kept this many days.
    Connections { days: u16 },
}

/// What an exit says of records (19 §19.4). A member may turn them on where the exit's setting is
/// off, so the days are always said.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct RecordsOffer {
    /// For a member who made no choice of its own.
    pub on: bool,
    pub days: u16,
}

impl RecordsOffer {
    /// What the exit keeps of a member that chose `choice`.
    pub fn outcome(&self, choice: RecordsChoice) -> Records {
        let on = match choice {
            RecordsChoice::ServerSetting => self.on,
            RecordsChoice::On => true,
            RecordsChoice::Off => false,
        };
        match on {
            true => Records::Connections { days: self.days },
            false => Records::Counts,
        }
    }
}

/// Whom a server serves.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Audience {
    /// Every member of the workspace who holds Use VPN now. The admin's advertised list only
    /// decides who is shown the server; it admits nobody.
    Workspace,
    /// The people its operator named. Who they are stays with the exit, which admits each by its
    /// own list; the offer names nobody, so no one it reaches learns who else uses the exit.
    Named,
}

/// A server's offer. Small, and enough to choose and to connect.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ServerOffer {
    pub label: String,
    /// The operator's own statement, or absent; never guessed.
    pub region: Option<String>,
    pub serves: Serves,
    pub v4_pool: Option<IpNet>,
    /// A unique-local /64: a client's address is this prefix and its account id (07 §7.3).
    pub v6_prefix: Option<IpNet>,
    pub resolvers: Vec<IpAddr>,
    pub mtu: u16,
    pub records: RecordsOffer,
    /// Kilobits a second, in all and per member; each may be unlimited.
    pub limit: ResourceLimit<Bound<u32>>,
    pub audience: Audience,
}

impl ServerOffer {
    /// SHA3-256 of the offer's bincode bytes: what an advertised entry names, so a client can
    /// check the node's own `Hello` says what the admin's list said (§3.4, check 5).
    pub fn digest(&self) -> [u8; 32] {
        let bytes = bincode::serialize(self).expect("an offer always serializes");
        Sha3_256::digest(bytes).into()
    }
}

/// The VPN setting's body in a `Hello`. A node with the `SERVER` bit carries `offer`; the
/// workspace server also carries the list of other nodes it advertises.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct VpnHelloBody {
    pub offer: Option<ServerOffer>,
    pub advertised: Option<SignedAdvertisedList>,
    /// An account to its own workspace server only: whom it asks to be confirmed to, and the
    /// rooms its exit is offered to (07 §7.10). Never in a `Hello` to a peer.
    #[serde(default, deserialize_with = "crate::confirm::appended")]
    pub account: Option<crate::confirm::AccountSays>,
    /// The workspace server's answer to it.
    #[serde(default, deserialize_with = "crate::confirm::appended")]
    pub server: Option<crate::confirm::ServerSays>,
    /// The workspace server's identity key, which signed `advertised`; only beside a list. A
    /// member that pinned no key checks it against the id the server named at sign-in.
    #[serde(default, deserialize_with = "crate::confirm::appended")]
    pub server_key: Option<Vec<u8>>,
    /// The workspace's setting for connection records, beside `server`'s answer: an exit that
    /// follows it goes by it (19 §19.5).
    #[serde(default, deserialize_with = "crate::confirm::appended")]
    pub workspace_records: Option<bool>,
}

impl VpnHelloBody {
    pub fn encode(&self) -> Vec<u8> {
        bincode::serialize(self).expect("a VPN body always serializes")
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        crate::codec::decode_bounded(bytes)
    }
}

#[cfg(test)]
pub(crate) fn sample_offer() -> ServerOffer {
    ServerOffer {
        label: "Frankfurt".into(),
        region: Some("DE".into()),
        serves: Serves::Internet,
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()),
        v6_prefix: Some(IpNet::new("fd77::".parse().unwrap(), 64).unwrap()),
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        mtu: VPN_MTU,
        records: RecordsOffer {
            on: false,
            days: 30,
        },
        limit: ResourceLimit {
            total: Bound::Unlimited,
            per_peer: Bound::Unlimited,
        },
        audience: Audience::Workspace,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_body_round_trips_and_garbage_is_refused() {
        let body = VpnHelloBody {
            offer: Some(sample_offer()),
            ..VpnHelloBody::default()
        };
        assert_eq!(VpnHelloBody::decode(&body.encode()), Ok(body));
        assert!(VpnHelloBody::decode(&[0xff; 7]).is_err());
    }

    #[test]
    fn the_digest_moves_with_any_field() {
        let a = sample_offer();
        let mut b = a.clone();
        b.records.on = true;
        assert_eq!(a.digest(), sample_offer().digest());
        assert_ne!(a.digest(), b.digest());
    }
}
