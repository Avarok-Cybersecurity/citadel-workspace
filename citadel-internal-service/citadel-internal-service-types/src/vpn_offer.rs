//! A person lends this computer's line to others of their workspace (docs/plans/vpn/07-exit.md
//! §7.13), as the page sees it: what the account chose, whether the computer can, and what runs.
//! The requests are `InternalServiceRequest::{GetVpnOffer, SetVpnOffer}`, answered with
//! `InternalServiceResponse::{VpnOffer, VpnOfferFailure}`; `VpnOfferNotification` says a change.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::vpn_records::{VpnCannotWrite, VpnLendRecords};

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Who may use the line, each only while the workspace lets them use VPN.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnOfferedTo {
    Everybody,
    /// These accounts, and whoever is named on the lists of these rooms.
    Chosen {
        #[cfg_attr(feature = "typescript", ts(type = "bigint[]"))]
        people: Vec<u64>,
        rooms: Vec<String>,
    },
}

/// What the others may take of the line, in kilobits a second.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnOfferLimits {
    pub total_kbps: u32,
    pub per_person_kbps: u32,
}

/// Everything the account chose about lending, saved whole by `SetVpnOffer`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnOffer {
    pub enabled: bool,
    pub to: VpnOfferedTo,
    pub limits: VpnOfferLimits,
    /// Ports on the internet that nobody reaches through this line, beside those of outgoing mail.
    pub blocked_ports: Vec<u16>,
    pub records: VpnLendRecords,
}

impl VpnOffer {
    /// What an account that never chose has: off, to nobody, 50 Mbit/s in all and 20 a person,
    /// records off, and 30 days and 100 MB for those of people who turn them on.
    pub fn unchosen() -> Self {
        Self {
            enabled: false,
            to: VpnOfferedTo::Chosen {
                people: Vec::new(),
                rooms: Vec::new(),
            },
            limits: VpnOfferLimits {
                total_kbps: 50_000,
                per_person_kbps: 20_000,
            },
            blocked_ports: Vec::new(),
            records: VpnLendRecords {
                on: false,
                days: 30,
                most_mb: 100,
            },
        }
    }
}

/// Why this computer cannot lend its line, as its VPN helper says.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnCannotLend {
    /// Only Linux can.
    NotOnThisSystem,
    /// The agent was not installed by the package.
    NotInstalledThisWay,
    /// The helper speaks another version.
    NeedsUpdate,
    /// No administrator of this computer allowed this person, or one took it back.
    NotAllowed,
    /// Another person of this computer has the VPN on.
    AnotherPersons,
    /// This computer lends its line already, for another account.
    AlreadyShared,
    /// No way to the internet over IPv4.
    NoUplink,
    /// A firewall on this computer forbids it.
    FirewallForbids,
    /// No range of addresses is free of the networks this computer is on.
    Overlap,
    /// The network could not be changed, or somebody else changed it.
    Failed,
    /// Something of an earlier time could not be put back yet.
    Unrestored,
    /// The helper stopped.
    HelperGone,
    /// The workspace's server is of a version that confirms nobody to this computer.
    WorkspaceTooOld,
}

/// Why lending ended though it is turned on.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnOfferEnd {
    CannotLend(VpnCannotLend),
    ComputerSlept,
    /// The server that answered is not known to be the workspace's, so nobody can be confirmed.
    ServerNotKnown,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnOfferState {
    Off,
    On,
    /// It stays so until the account turns it on again or signs in anew.
    Ended {
        because: VpnOfferEnd,
    },
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnOfferView {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub offer: VpnOffer,
    /// `None`: it can. While it lends, it can.
    pub cannot_lend: Option<VpnCannotLend>,
    pub state: VpnOfferState,
    /// Who uses the line now.
    #[cfg_attr(feature = "typescript", ts(type = "bigint[]"))]
    pub used_by: Vec<u64>,
    /// While it lends and cannot write the records of those who are recorded.
    pub cannot_write: Option<VpnCannotWrite>,
}

/// Why `GetVpnOffer` or `SetVpnOffer` failed; nothing was saved.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnOfferRefusal {
    /// This agent was built without VPN.
    NotBuilt,
    NotYourSession,
    /// The agent's store could not be read or written, or no session is there.
    Unavailable,
    TooManyPeople {
        max: u16,
    },
    TooManyRooms {
        max: u16,
    },
    /// Turned on for nobody.
    NobodyChosen,
    /// A limit of nothing, or more for one person than for all.
    BadLimits,
    /// Days outside 1 to 365, or no room for records.
    BadRecords,
    TooManyPorts {
        max: u16,
    },
    CannotLend(VpnCannotLend),
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnOfferFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub reason: VpnOfferRefusal,
}
