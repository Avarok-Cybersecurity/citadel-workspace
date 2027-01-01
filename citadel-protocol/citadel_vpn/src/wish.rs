//! What a member lets an exit keep of it (docs/plans/vpn/19-connection-records.md §19.4): its
//! choice, as each `ask` carries it, and the days it agreed to for the exit in use.

use crate::frame::{Ask, RecordsChoice};
use crate::offer::Records;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Wish {
    pub ask: Ask,
    /// The most days this member agreed that the exit may keep its connections; `None` where it
    /// agreed to none.
    pub agreed: Option<u16>,
}

impl Wish {
    /// The most days a grant may say.
    fn most_days(&self) -> Option<u16> {
        self.agreed
            .filter(|_| self.ask.records != RecordsChoice::Off)
    }

    /// Whether a grant that says `records` is one this member chose and agreed to.
    pub fn allows(&self, records: Records) -> bool {
        match records {
            Records::Counts => true,
            Records::Connections { days } => self.most_days().is_some_and(|most| days <= most),
        }
    }

    /// Whether nothing may be recorded, whatever the exit states.
    pub fn allows_none(&self) -> bool {
        self.most_days().is_none()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frame::Want;

    /// Control: leave the choice out of `most_days`, and `Off` lets a recording exit pass.
    #[test]
    fn a_grant_may_say_no_more_than_was_chosen_and_agreed_to() {
        let wish = |records, agreed| Wish {
            ask: Ask {
                want: Want::Everything,
                records,
                round: 0,
            },
            agreed,
        };
        let kept = |days| Records::Connections { days };
        for choice in [RecordsChoice::ServerSetting, RecordsChoice::On] {
            assert!(wish(choice, Some(7)).allows(kept(7)));
            assert!(wish(choice, Some(7)).allows(Records::Counts));
            assert!(!wish(choice, Some(7)).allows(kept(8)), "longer");
            assert!(!wish(choice, None).allows(kept(1)), "never agreed");
            assert!(wish(choice, None).allows_none());
        }
        let off = wish(RecordsChoice::Off, Some(7));
        assert!(off.allows_none() && !off.allows(kept(1)) && off.allows(Records::Counts));
    }
}
