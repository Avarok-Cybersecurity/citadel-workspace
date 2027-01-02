//! How much of the size an operator allows is taken by connection records, and by whom
//! (docs/plans/vpn/19-connection-records.md §19.8). Pure: the caller says what it wrote and what
//! it deleted.
//!
//! A member may take as much as is still free, and no more. So one member never takes over half
//! of the size, two never over two thirds, and there is always room for one more: nobody stops
//! another's service by making connections.

use std::collections::{BTreeMap, HashMap, HashSet};

/// Below this much free, nothing more is begun: a line and a day's first line fit in it.
const LEAST_FREE: u64 = 1024;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Share {
    /// More may be written.
    Left,
    /// This member has its share; others go on.
    MemberFull,
    /// The size is taken.
    Full,
}

#[derive(Clone, Debug)]
pub struct RecordSpace {
    limit: u64,
    /// By day, the bytes of each member's lines, and under `None` what is nobody's.
    days: BTreeMap<u64, HashMap<Option<u64>, u64>>,
}

impl RecordSpace {
    pub fn new(limit: u64) -> Self {
        Self {
            limit,
            days: BTreeMap::new(),
        }
    }

    /// `bytes` were written to `day`'s file, for `member` or, with `None`, for nobody.
    pub fn wrote(&mut self, day: u64, member: Option<u64>, bytes: usize) {
        *self.days.entry(day).or_default().entry(member).or_default() += bytes as u64;
    }

    pub fn deleted(&mut self, day: u64) {
        drop(self.days.remove(&day));
    }

    /// The days there is a file of.
    pub fn days(&self) -> Vec<u64> {
        self.days.keys().copied().collect()
    }

    /// Who may go on being recorded.
    pub fn shares(&self) -> Shares {
        let mut own: HashMap<u64, u64> = HashMap::new();
        let mut taken = 0;
        for (member, bytes) in self.days.values().flatten() {
            taken += bytes;
            if let Some(member) = member {
                *own.entry(*member).or_default() += bytes;
            }
        }
        let free = self.limit.saturating_sub(taken);
        Shares {
            full: free < LEAST_FREE,
            members: own
                .into_iter()
                .filter_map(|(member, bytes)| (bytes > free).then_some(member))
                .collect(),
        }
    }
}

/// What is left of the size, and to whom.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Shares {
    full: bool,
    /// Those who have their share.
    members: HashSet<u64>,
}

impl Shares {
    /// Whether `member`'s connections may go on being recorded.
    pub fn room(&self, member: u64) -> Share {
        match (self.full, self.members.contains(&member)) {
            (true, _) => Share::Full,
            (false, true) => Share::MemberFull,
            (false, false) => Share::Left,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIZE: u64 = 1_000_000;

    /// Writes for `member` until it is refused; what it took.
    fn fill(space: &mut RecordSpace, member: u64) -> u64 {
        let mut took = 0;
        while space.shares().room(member) == Share::Left {
            space.wrote(1, Some(member), 100);
            took += 100;
        }
        took
    }

    /// Control: refuse at the size alone, and the first member takes all of it.
    #[test]
    fn one_member_never_takes_what_another_needs() {
        let mut space = RecordSpace::new(SIZE);
        let first = fill(&mut space, 7);
        assert!((SIZE / 2..=SIZE / 2 + 100).contains(&first), "{first}");
        assert_eq!(space.shares().room(7), Share::MemberFull);
        let second = fill(&mut space, 8);
        assert!(second >= SIZE / 4 - 100, "{second}");
        assert_eq!(space.shares().room(9), Share::Left);
    }

    #[test]
    fn a_deleted_day_gives_its_room_back() {
        let mut space = RecordSpace::new(SIZE);
        space.wrote(1, Some(7), 600_000);
        space.wrote(2, Some(7), 100);
        assert_eq!(space.shares().room(7), Share::MemberFull);
        space.deleted(1);
        assert_eq!(
            (space.shares().room(7), space.days()),
            (Share::Left, vec![2])
        );
    }

    #[test]
    fn a_size_that_is_taken_is_full_for_everybody() {
        let mut space = RecordSpace::new(SIZE);
        space.wrote(1, None, SIZE as usize - 1000);
        assert_eq!(
            (space.shares().room(7), space.shares().room(8)),
            (Share::Full, Share::Full)
        );
    }
}
