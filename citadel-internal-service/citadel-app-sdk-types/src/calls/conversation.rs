//! `conversation` (`ui.conversation`): the page draws a conversation the app describes, with the
//! chat's own message list and composer, in the app's place and inside a frame the app cannot
//! change. Every string is shown as plain text. What the person does comes back as
//! `AppEvent::Conversation`. The page keeps the rows until the app removes them, hides the
//! conversation, or ends.

pub use super::conversation_look::*;
use super::DialogAction;
use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;

/// Bounds the host holds a call to; one over any of them is refused whole.
pub const LIMIT_CONVERSATION: &str = "conversation";
/// Rows the page keeps. The app removes old ones before it adds more.
pub const CONVERSATION_MAX_ROWS: usize = 500;
/// Rows one `ConversationRows` may put, and ids it may remove.
pub const CONVERSATION_MAX_ROWS_PER_CALL: usize = 100;
/// Characters of a row's text, or of an acknowledgement's.
pub const CONVERSATION_MAX_TEXT_CHARS: usize = 8192;
/// Characters of an id, a name or any other line.
pub const CONVERSATION_MAX_LINE_CHARS: usize = 512;
/// Entries of any other list: parties, asides, their items, lines, words, actions.
pub const CONVERSATION_MAX_ENTRIES: usize = 64;

abi_types! {
    /// A line of words, and a time that ends it. The page writes the time as this browser writes
    /// times, so an app never formats one.
    pub struct ConversationLine {
        pub text: String,
        pub at_ms: Option<u64>,
    }

    /// Somebody who writes or is written to: here, a machine. Never a member of the workspace.
    pub struct ConversationParty {
        pub id: String,
        pub name: String,
        /// Its state in words ("online", "last heard" and when).
        pub state: ConversationLine,
        pub lines: Vec<String>,
        /// The heading it is listed under.
        pub group: Option<String>,
        /// Whether the person may choose it to write to.
        pub writable: bool,
        /// A coding agent, where it is one (minor 3).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub bot: Option<ConversationBot>,
    }

    #[serde(rename_all = "snake_case")]
    pub enum ConversationComposer {
        /// This conversation is only read.
        Absent,
        /// Nothing can be sent now, and `why`. What was typed stays.
        Off { why: String },
        On { max_bytes: u32 },
    }

    pub struct ConversationItem {
        pub title: String,
        pub lines: Vec<ConversationLine>,
        /// The coding agent it is about (minor 3).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub bot: Option<ConversationBot>,
    }

    /// A list beside the conversation: work under way, open tasks.
    pub struct ConversationAside {
        pub heading: String,
        pub items: Vec<ConversationItem>,
        /// Said when there are no items.
        pub empty: String,
    }

    pub struct ConversationView {
        /// Said above the rows while it holds ("Not connected. Last updated" and when).
        pub notice: Option<ConversationLine>,
        /// Who sees this conversation.
        pub audience: String,
        /// Said when there are no rows.
        pub empty: ConversationLine,
        pub parties: Vec<ConversationParty>,
        /// The choice of all writable parties together ("Every machine").
        pub everyone: String,
        pub composer: ConversationComposer,
        pub asides: Vec<ConversationAside>,
        pub actions: Vec<DialogAction>,
    }

    pub struct ConversationCopy {
        pub label: String,
        pub text: String,
    }

    pub struct ConversationField {
        pub label: String,
        pub hint: String,
        pub max_chars: u32,
    }

    /// One step before there is a conversation: signing in, or why it cannot start.
    pub struct ConversationCard {
        pub heading: String,
        pub lines: Vec<String>,
        /// A text to take elsewhere, with a button that copies it.
        pub copy: Option<ConversationCopy>,
        /// Words to compare, shown large.
        pub words: Vec<String>,
        /// Its text comes with whichever action is chosen.
        pub field: Option<ConversationField>,
        pub error: Option<String>,
        /// Something is under way: the actions wait.
        pub busy: bool,
        pub actions: Vec<DialogAction>,
        /// Steps to follow, and what is waited for (minor 3).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub guide: Option<Box<ConversationGuide>>,
    }

    #[serde(rename_all = "snake_case")]
    pub enum ConversationFace {
        Card(ConversationCard),
        View(ConversationView),
    }

    /// Show this in the app's place, instead of what was shown before. The rows are kept apart.
    pub struct ConversationShow {
        pub face: ConversationFace,
        /// How it is dressed (minor 3). Absent: plain, as before.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub look: Option<Box<ConversationLook>>,
    }

    pub struct ConversationAck {
        pub by: String,
        pub at_ms: u64,
        pub text: Option<String>,
    }

    pub struct ConversationRow {
        pub id: String,
        /// The party that wrote it.
        pub from: String,
        /// Who wrote it, as shown.
        pub sender: String,
        /// Written here, by the person themselves.
        pub own: bool,
        /// The parties it is for; empty when it is for all of them.
        pub to: Vec<String>,
        pub to_label: Option<String>,
        pub at_ms: u64,
        pub text: String,
        /// Whom it still waits for, in words.
        pub waiting: Option<String>,
        pub acks: Vec<ConversationAck>,
        /// The coding agent that wrote it (minor 3).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub bot: Option<ConversationBot>,
    }

    /// Add or replace rows by id, and remove others. The page orders them by time.
    pub struct ConversationRows {
        pub put: Vec<ConversationRow>,
        pub gone: Vec<String>,
    }

    /// What became of a `Send`: taken, or `refused` with what to tell the person, shown as it is
    /// (whether it may have gone is the app's to say). The page keeps the text until then.
    pub struct ConversationAnswer {
        pub send: u32,
        pub refused: Option<String>,
    }

    /// Give the place back to the app's canvas, and forget the rows.
    pub struct ConversationHide {}

    #[serde(rename_all = "snake_case")]
    pub enum ConversationEvent {
        /// The person sends `text` to the parties `to`. Answer it with `ConversationAnswer`.
        Send { send: u32, to: Vec<String>, text: String },
        /// An action of the card or the view; `text` is the card's field, where it has one.
        Action { id: String, text: Option<String> },
    }
}

impl From<String> for ConversationLine {
    fn from(text: String) -> Self {
        Self { text, at_ms: None }
    }
}

impl From<&str> for ConversationLine {
    fn from(text: &str) -> Self {
        String::from(text).into()
    }
}
