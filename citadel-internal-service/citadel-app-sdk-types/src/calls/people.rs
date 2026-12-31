//! `window` (`window.people`): who else has this app open in the window it is in. The window knows,
//! and tells the app; an app never says who is there, and is not told in a place that has no
//! window (a tab, a page), where the call is refused `Unavailable("people")`.

use alloc::string::String;
use alloc::vec::Vec;

/// The most people the host names.
pub const PEOPLE_MAX: usize = 200;
/// Characters of a name; a longer one is cut.
pub const PEOPLE_MAX_NAME_CHARS: usize = 128;

abi_types! {
    #[serde(rename_all = "snake_case")]
    pub enum PersonKind {
        Person,
        Bot,
    }

    /// Someone else who is in the window.
    pub struct PersonHere {
        /// The same for this person each time in this app, and another in every other app. It is
        /// no account and no address: nothing can be sent to it, and no other call takes it.
        pub id: String,
        /// What the member's own workspace calls them.
        pub name: String,
        pub kind: PersonKind,
    }

    /// Everyone else in the window, people first, each as they came; never the member themself.
    /// Empty on a desktop that is not shared.
    pub struct PeopleHere {
        pub people: Vec<PersonHere>,
    }

    /// Who is here now. Whoever comes or goes afterwards arrives as `AppEvent::People`.
    pub struct WindowPeople {}
}
