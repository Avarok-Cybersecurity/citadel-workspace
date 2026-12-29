//! What the helper remembers beside the journal: it outlives the journal, which an "off" clears,
//! and a journal that cannot be read. Whose the tunnel is, and the last end each person was not
//! told of.

use citadel_vpn_helper_client::wire::{Ended, Why};
use serde::{Deserialize, Serialize};

const VERSION: u16 = 1;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Record {
    version: u16,
    /// The person (a user number) whose tunnel was applied last, and its number.
    pub owner: Option<u32>,
    pub tunnel: u64,
    /// Since when the journal cannot be read, in Unix seconds.
    pub unread_since: Option<u64>,
    /// The last end of each person's tunnel that they were not told of, the newest last.
    pub ends: Vec<End>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct End {
    pub owner: Option<u32>,
    pub tunnel: u64,
    pub why: Why,
    pub at_unix: u64,
}

impl Default for Record {
    fn default() -> Self {
        Self {
            version: VERSION,
            owner: None,
            tunnel: 0,
            unread_since: None,
            ends: Vec::new(),
        }
    }
}

impl Record {
    pub fn encode(&self) -> Vec<u8> {
        bincode::serialize(self).expect("a record always serializes")
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        let record: Record = citadel_vpn::codec::decode_strict(bytes)?;
        match record.version {
            VERSION => Ok(record),
            other => Err(format!("record version {other}")),
        }
    }
}

impl End {
    /// As it is told to `person`; nobody else is told. An end whose person is not known is told
    /// to whoever comes.
    pub fn told_to(&self, person: Option<u32>, now: u64, on_disk: bool) -> Option<Ended> {
        may(self.owner, person).then(|| Ended {
            tunnel: self.tunnel,
            why: self.why,
            secs_ago: u32::try_from(now.saturating_sub(self.at_unix)).unwrap_or(u32::MAX),
            on_disk,
        })
    }
}

/// Whether `person` may turn off or replace what is `owner`'s: the person itself, or root. Unknown
/// is not a reason to leave a machine blocked: then anyone the helper answers may.
pub fn may(owner: Option<u32>, person: Option<u32>) -> bool {
    owner.is_none() || person == owner || person == Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_its_person_and_root_may_and_anyone_when_nobody_knows() {
        for (owner, person, want) in [
            (Some(1000), Some(1000), true),
            (Some(1000), Some(0), true),
            (Some(1000), Some(1001), false),
            (Some(1000), None, false),
            (None, Some(1001), true),
        ] {
            assert_eq!(may(owner, person), want, "{owner:?} {person:?}");
        }
    }

    #[test]
    fn a_record_round_trips_and_another_version_is_refused() {
        let mut record = Record {
            owner: Some(1000),
            tunnel: 9,
            ..Record::default()
        };
        assert_eq!(Record::decode(&record.encode()), Ok(record.clone()));
        record.version += 1;
        assert!(Record::decode(&record.encode()).is_err());
    }
}
