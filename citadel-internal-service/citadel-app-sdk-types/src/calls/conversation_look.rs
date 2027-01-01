//! The look of a conversation (ABI minor 3): a skin the page owns, chosen by name; a title and
//! the sections of the app; pictures for bots; tiles; and a guide of steps to copy. The app still
//! sends words only. Every colour, shape, picture and mark is the page's own, from a fixed set.
//! A host before minor 3 leaves all of it out and draws the conversation as it did.

use super::conversation::ConversationCopy;
use super::DialogAction;
use alloc::string::String;
use alloc::vec::Vec;

abi_types! {
    /// How the page dresses the app's place.
    #[derive(Copy, Eq)]
    #[serde(rename_all = "snake_case")]
    pub enum ConversationSkin {
        /// The workspace's own colours.
        Plain,
        /// A drawn landscape under frosted, rounded cards.
        Landscape,
    }

    /// A drawing of the page's, by name.
    #[derive(Copy, Eq)]
    #[serde(rename_all = "snake_case")]
    pub enum ConversationIcon {
        Tiles,
        Notes,
        Tree,
        Bell,
        Machine,
        Setup,
    }

    /// A part of the app the person can go to. Choosing it comes back as `Action { id }`.
    pub struct ConversationSection {
        pub id: String,
        pub label: String,
        pub icon: ConversationIcon,
    }

    /// What a view's parties are drawn as.
    #[derive(Copy, Eq)]
    #[serde(rename_all = "snake_case")]
    pub enum ConversationLayout {
        /// A list beside the notes.
        Notes,
        /// A tile each, and no notes.
        Tiles,
    }

    pub struct ConversationLook {
        pub skin: ConversationSkin,
        /// Shown large above the face, with `subtitle` as one line under it.
        pub title: String,
        pub subtitle: String,
        pub sections: Vec<ConversationSection>,
        /// The section shown now, by id.
        pub section: Option<String>,
        pub layout: ConversationLayout,
        /// Nothing is known yet: the page draws the shapes of what will come, and says nothing
        /// of what there is or is not.
        pub loading: bool,
        /// Offered with the parties, and where there are none ("Set up a machine").
        pub add: Option<DialogAction>,
    }

    /// What a bot's own client states it runs on. Nothing proves it.
    pub struct ConversationClaim {
        pub provider: String,
        pub model: String,
    }

    /// A writer or party that is a coding agent. The page draws a square picture for it, the
    /// same one for the same `key`, with the page's own mark, and the word "Bot".
    pub struct ConversationBot {
        pub key: String,
        /// Absent: the page says that provider and model are not stated.
        pub claim: Option<ConversationClaim>,
    }

    #[derive(Copy, Eq)]
    #[serde(rename_all = "snake_case")]
    pub enum ConversationStatusKind {
        /// Under way: the page shows that it waits.
        Waiting,
        Done,
        /// Longer than expected: what to try is in the text.
        Late,
    }

    pub struct ConversationStatus {
        pub kind: ConversationStatusKind,
        pub text: String,
    }

    pub struct ConversationStep {
        pub heading: String,
        pub lines: Vec<String>,
        pub copy: Option<ConversationCopy>,
    }

    /// Steps a card leads through, and what it waits for. The app shows the card again as that
    /// changes; what the person typed stays.
    pub struct ConversationGuide {
        pub steps: Vec<ConversationStep>,
        pub status: Option<ConversationStatus>,
    }
}
