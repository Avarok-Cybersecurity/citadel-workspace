//! The helper's pure half: what it accepts, what it records, what it undoes, and the rule text
//! it writes. No I/O and no clock: time is passed in.

pub mod admit;
pub mod callers;
pub mod calling;
pub mod follow;
pub mod gone;
pub mod journal;
pub mod nft;
pub mod pf;
pub mod record;
pub mod recovery;
pub mod route;
pub mod rules;
pub mod share;
pub mod share_record;

#[cfg(test)]
mod admit_tests;
#[cfg(test)]
mod calling_tests;
#[cfg(test)]
mod gone_tests;
#[cfg(test)]
mod journal_tests;
#[cfg(test)]
mod lan_tests;
#[cfg(test)]
pub(crate) mod packet;
#[cfg(test)]
mod render_tests;
#[cfg(test)]
mod split_tests;
