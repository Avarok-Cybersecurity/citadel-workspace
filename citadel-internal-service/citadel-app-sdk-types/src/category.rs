//! The groups people decide about an app's permissions in. Which capability is in which is a column
//! of the capability table (`capability.rs`); the sentences people read are the page's.

use serde::{Deserialize, Serialize};

/// The version of the category and default columns. Raised with every change to either, so a
/// workspace knows which table its rules were last read under (`tests/grant_table.rs`).
pub const GRANT_TABLE_VERSION: u32 = 1;

/// What an app reaches with a permission.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "snake_case")]
pub enum GrantCategory {
    /// The app's own screen, its own private notes, the time. It cannot reach other people, the
    /// network, files, devices, or anything the person did not put into that app.
    Basics,
    /// Pages and files, never more than the person could reach.
    PagesAndFiles,
    /// Who is here, chat, and data other people see.
    PeopleAndChat,
    /// Other members' copies of an app.
    BetweenMembers,
    /// The device's notifications and clipboard.
    ThisDevice,
    /// Websites, other servers, the home or office network.
    Network,
}

impl GrantCategory {
    pub const ALL: [GrantCategory; 6] = [
        Self::Basics,
        Self::PagesAndFiles,
        Self::PeopleAndChat,
        Self::BetweenMembers,
        Self::ThisDevice,
        Self::Network,
    ];
}
