//! `text` (`ui.text`): a field of plain text the page draws in the app's place, with its own
//! caret, selection, undo, finding and line wrapping. The app gives it a text, reads what became
//! of it, and says whether that is saved; the page says so in the same words for every app.
//!
//! The page keeps what is not saved yet on this device (`TextDraft`), sealed, from the moment it
//! is typed until the app says it is saved, so a page that ends loses none of it.

use super::DialogAction;
use alloc::string::String;
use alloc::vec::Vec;

/// Bounds the host holds a call to; one over any of them is refused whole. `TextRead` is refused
/// so too while the text is longer than the field may hold.
pub const LIMIT_TEXT: &str = "text";
/// The largest text a field may hold, in bytes of UTF-8: what `TextShow::max_bytes` may ask for.
pub const TEXT_MAX_BYTES: u32 = 4 * 1024 * 1024;
/// Characters of a label, a placeholder, a reason or any other line.
pub const TEXT_MAX_LINE_CHARS: usize = 512;
/// How long typing rests before `TextEvent::Changed`.
pub const TEXT_SETTLES_MS: u32 = 400;
/// The longest a change waits for `TextEvent::Changed` while typing goes on.
pub const TEXT_SETTLES_WITHIN_MS: u32 = 1000;
/// The policy reason a `TextShow` with `only_at` is refused with when the text has moved on.
pub const REFUSED_TYPED_SINCE: &str = "typed_since";
/// Actions beside "Not saved".
pub const TEXT_MAX_ACTIONS: usize = 3;

abi_types! {
    /// Where the page keeps what is typed and not saved.
    pub struct TextKeep {
        /// Which text it is, among the app's own.
        pub name: String,
        /// The saved text it was typed over, in the app's words; given back with a draft.
        pub base: String,
    }

    /// Show this text in the app's place. The field keeps its caret when it already shows
    /// `keep.name`; anything else is a new text, with nothing to undo.
    pub struct TextShow {
        /// The field's name, for who cannot see it ("Text of Notes.txt").
        pub label: String,
        pub text: String,
        /// Shown in the field while it is empty.
        pub placeholder: String,
        /// Why nothing can be typed; null where it can.
        pub read_only: Option<String>,
        /// A longer text is never cut: the person is told it is not saved, and by how much it is
        /// too long. At most [`TEXT_MAX_BYTES`].
        pub max_bytes: u32,
        /// Null for a text that is not worth keeping.
        pub keep: Option<TextKeep>,
        /// Only while the field is still at this revision: one the person has typed past refuses
        /// it ([`REFUSED_TYPED_SINCE`]), and goes on showing what they typed.
        pub only_at: Option<u32>,
    }

    /// What was typed over `base` and never saved, from a page that ended.
    pub struct TextDraft {
        pub base: String,
        pub text: String,
    }

    pub struct TextShown {
        /// The revision this text is.
        pub revision: u32,
        /// What was kept under `keep.name`, until a `TextState::Saved`.
        pub draft: Option<TextDraft>,
    }

    /// What the field holds now; reply `TextValue`.
    pub struct TextRead {}

    pub struct TextValue {
        /// Goes up with every change, the person's and the app's.
        pub revision: u32,
        pub text: String,
    }

    #[serde(rename_all = "snake_case")]
    pub enum TextState {
        /// `revision` is saved, and is what `base` names from now on. Typed past already, the
        /// field goes on saying that it is saving.
        Saved { revision: u32, base: String },
        Saving,
        /// It is not saved, and why. What was typed stays.
        Unsaved { why: String, actions: Vec<DialogAction> },
        /// It is in no file yet, which is as it should be: one line that says so ("Not saved
        /// yet"). ABI minor 6.
        New { said: String },
    }

    pub struct TextMark {
        pub state: TextState,
    }

    /// Give the place back to the app's canvas.
    pub struct TextHide {}

    #[serde(rename_all = "snake_case")]
    pub enum TextEvent {
        /// The person changed the text and rests, or has typed on for [`TEXT_SETTLES_WITHIN_MS`]:
        /// it is time to read it and save it. Not said of a text over `max_bytes`.
        Changed { revision: u32 },
        /// An action of `TextState::Unsaved`.
        Action { id: String },
    }
}
