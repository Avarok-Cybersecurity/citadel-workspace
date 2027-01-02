//! `ui` (`work`): the units of work an app hands to other computers, as the app itself reports
//! them, so that the person whose window it is sees who works for them, and can take work back.
//! Nothing is sent anywhere by this: it is a report to the page. The page times each computer by
//! its own clock and says that the rest is the app's word.
//!
//! A unit goes `Waiting -> Sent -> Back -> Checked`. One that gets no answer is `Lost`, and is then
//! sent again or done by the app itself (`Here`), also when the person takes it back
//! (`AppEvent::WorkStop`). A step that does not follow from the last is ignored, and so is the
//! whole report when it is over a bound here ([`LIMIT_WORK`]).

use alloc::string::String;
use alloc::vec::Vec;

/// The limit a report over one of the bounds below is refused with.
pub const LIMIT_WORK: &str = "work";
/// The limit more than [`WORK_MAX_PER_S`] reports in a second are refused with.
pub const LIMIT_WORK_RATE: &str = "work_rate";
/// Units of one report.
pub const WORK_MAX_UNITS: usize = 256;
/// Units waiting or out at once. Of the ones that are back, the page keeps this many to check.
pub const WORK_MAX_OPEN: usize = 4096;
/// Different computers of one running app.
pub const WORK_MAX_HOSTS: usize = 64;
pub const WORK_MAX_NAME_CHARS: usize = 128;
pub const WORK_MAX_PER_S: u32 = 10;

abi_types! {
    /// Whose computer does a unit.
    #[serde(rename_all = "snake_case")]
    pub enum WorkHost {
        /// A member's: the username the unit was sent to. The page names them only to somebody
        /// who can see that member, and says "a volunteer" to everybody else.
        Member { username: String },
        /// The workspace's own server.
        Server,
    }

    #[serde(rename_all = "snake_case")]
    pub enum WorkStep {
        /// Cut, and at no computer yet.
        Waiting,
        /// Handed to `to`, with its part of the bytes sent.
        Sent { to: WorkHost, bytes: u32 },
        /// Its answer came, with its part of the bytes received.
        Back { bytes: u32 },
        /// Its answer was worked out again and compared.
        Checked { right: bool },
        /// The computer it was at went away or gave no answer.
        Lost,
        /// The app does it itself, on this computer.
        Here,
    }

    pub struct WorkUnit {
        /// The app's own number for the unit, never used twice while the app runs.
        pub id: u32,
        pub step: WorkStep,
    }

    /// What became of some units since the last report.
    pub struct ReportWork {
        pub units: Vec<WorkUnit>,
    }
}
