//! What an account lets the servers it uses keep of its connections (docs/plans/vpn/
//! 19-connection-records.md §19.4): its own choice, which counts for every server, and the days it
//! agreed to for each. An agreement follows a server down and never up. Pure: `consents` stores it.

use citadel_internal_service_types::vpn::VpnRecordsChoice;
use citadel_sdk::vpn::citadel_vpn::{Ask, Records, RecordsChoice, RecordsOffer, Want, Wish};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
pub(crate) struct MyRecords {
    pub(crate) choice: VpnRecordsChoice,
    /// How often the choice was changed. It never goes back, so no exit takes an older ask, sent
    /// before this agent started again, for the newest.
    round: u64,
    /// The most days each server may keep this account's connections.
    agreed: BTreeMap<u64, u16>,
}

/// What an account that never chose has.
impl Default for MyRecords {
    fn default() -> Self {
        Self {
            choice: VpnRecordsChoice::ServerSetting,
            round: 0,
            agreed: BTreeMap::new(),
        }
    }
}

impl MyRecords {
    pub(crate) fn choose(mut self, choice: VpnRecordsChoice) -> Self {
        if self.choice != choice {
            self.choice = choice;
            self.round += 1;
        }
        if choice == VpnRecordsChoice::Off {
            self.agreed.clear();
        }
        self
    }

    pub(crate) fn agree(mut self, server: u64, days: u16) -> Self {
        self.agreed.insert(server, days);
        self
    }

    fn says(&self) -> RecordsChoice {
        match self.choice {
            VpnRecordsChoice::ServerSetting => RecordsChoice::ServerSetting,
            VpnRecordsChoice::On => RecordsChoice::On,
            VpnRecordsChoice::Off => RecordsChoice::Off,
        }
    }

    /// What a server that states `stated` would keep of this account.
    pub(crate) fn kept_by(&self, stated: RecordsOffer) -> Records {
        stated.outcome(self.says())
    }

    /// The days to agree to before `server`, which states `stated`, may be used.
    pub(crate) fn due(&self, server: u64, stated: RecordsOffer) -> Option<u16> {
        match self.kept_by(stated) {
            Records::Counts => None,
            Records::Connections { days } => {
                let agreed = self.agreed.get(&server).is_some_and(|most| days <= *most);
                (!agreed).then_some(days)
            }
        }
    }

    /// The agreements held to what the servers state now: fewer days, or none, lower one.
    pub(crate) fn follow(mut self, now: impl IntoIterator<Item = (u64, RecordsOffer)>) -> Self {
        for (server, stated) in now {
            match self.kept_by(stated) {
                Records::Counts => drop(self.agreed.remove(&server)),
                Records::Connections { days } => {
                    if let Some(most) = self.agreed.get_mut(&server) {
                        *most = days.min(*most);
                    }
                }
            }
        }
        self
    }

    /// What a tunnel through `server` asks of it, and what it takes from it.
    pub(crate) fn wish(&self, server: u64, want: Want) -> Wish {
        Wish {
            ask: Ask {
                want,
                records: self.says(),
                round: self.round,
            },
            agreed: self.agreed.get(&server).copied(),
        }
    }
}

#[cfg(test)]
#[path = "my_records_tests.rs"]
mod tests;
